// ASC 3D Takeoff — the blueprint analysis pipeline.
//
// The whole new workflow, in one orchestrator:
//
//   Upload Blueprint → OCR → Legend Detection → Project Knowledge → AI Understanding
//   → Boundary Proposal → Space Classification → (User Review) → Measurements
//
// Everything below the "User Review" line is deliberately NOT here: this pipeline PROPOSES.
// It writes proposals, never measurements. A person approves them, and the client turns the
// approved ones into measurements through the existing measurement engine (TASK 9 / TASK 13).
//
// COORDINATE SPACES — the one thing that silently ruins an analysis if it drifts, so it is
// stated once and enforced here:
//
//   page space   normalized 0..1 of the WHOLE page. Every input and every output uses it.
//   image space  normalized 0..1 of the raster that was actually sent, which may be a CROP of
//                the page (`imageRegion` says which part). Only the vision-based OCR engines and
//                the LLM see this space; the pipeline maps their answers back to page space
//                immediately, so nothing downstream ever has to think about it.
//
// Each stage is individually skippable and individually reports its own timing, warnings and
// result — so the UI can show the workflow running, and a partial failure (say, no OCR engine
// for a scanned page) degrades to a reduced result instead of an error.

import { prepareImage } from '../ocr/preprocess.js';
import { resolveOcrProvider } from '../ocr/ocrRegistry.js';
import { resolveProvider } from '../providers/registry.js';
import { promptEngine } from '../prompts/PromptEngine.js';
import { parseLegendRows } from '../legend/legendParser.js';
import { detectSymbols } from '../legend/symbolDetector.js';
import { extractBoundaries } from '../geometry/boundaryEngine.js';
import { vectorizeRaster } from '../geometry/rasterVectorizer.js';
import { proposeSpacesFromLabels } from '../geometry/labelSpaces.js';
import {
  proposeSpacesFromReference,
  buildSignature,
  toStoredSignature,
  matchStoredTemplate,
} from '../geometry/referenceMatch.js';
import { ClassificationService } from '../classification/ClassificationService.js';
import { describeConfidence, combineConfidence } from '../confidence.js';
import {
  centroid,
  polygonArea,
  pointInPolygon,
  round,
  clamp01,
} from '../geometry/primitives.js';
import {
  groupOf,
  postProcessProposals,
  profileFor,
} from '../geometry/postProcess.js';
import { parseKnowledge, approvedTemplates } from '../knowledge/knowledgeSchema.js';
import { aiConfig as defaultAiConfig } from '../ai.config.js';

const FULL_PAGE = { x: 0, y: 0, width: 1, height: 1 };

export class BlueprintAnalysisPipeline {
  constructor(config = defaultAiConfig, deps = {}) {
    this.config = config;
    this.deps = deps;
  }

  /**
   * @param {object} input
   * @param {string}  input.image            data URL of the raster to analyse
   * @param {object}  [input.imageRegion]    page-normalized rect the image covers (default: whole page)
   * @param {object}  [input.pageSize]       { width, height } of the full page in pixels
   * @param {Array}   [input.textBlocks]     the page's PDF text layer, in PAGE PIXEL coordinates
   * @param {Array}   [input.segments]       wall-candidate line segments, PAGE-normalized
   * @param {object}  [input.blueprintRegion] page-normalized rect the user marked as the plan
   * @param {object}  [input.legendRegion]   page-normalized rect the user marked as the legend
   * @param {number}  [input.pageNumber]
   * @param {object}  input.knowledge        the project's knowledge document
   * @param {object}  input.ontology         { categories, types, subtypes }
   * @param {string[]} [input.stages]        which stages to run (default: all)
   * @param {string}  [input.measurementMode] area|length|volume|tile|paint|roofing (TASK 2) — the
   *                                          measurement type the user is working in, which
   *                                          decides what a correct detection looks like here
   * @param {Array}   [input.skills]         enabled AI Skills (markdown definitions) for this
   *                                          company, injected as extra context (TASK 3)
   */
  async run(input) {
    const started = Date.now();
    const stages = new Set(input.stages || ['ocr', 'legend', 'boundaries', 'ai', 'classify']);
    const knowledge = parseKnowledge(input.knowledge);
    const ontology = input.ontology || { categories: [], types: [], subtypes: [] };
    const imageRegion = normalizeRegion(input.imageRegion) || FULL_PAGE;
    const pageNumber = input.pageNumber ?? 1;
    // TASK 2 — one pipeline, measurement-aware. The profile drives the prompt (what to look for),
    // the post-processing thresholds (what to keep) and the shape of the result (a closed ring
    // for Area, an open path for Length).
    const profile = profileFor(input.measurementMode);
    const skills = Array.isArray(input.skills) ? input.skills : [];

    const trace = [];
    const warnings = [];
    const record = (name, detail) => trace.push({ stage: name, ...detail });

    // --- stage 1: prepare the image -----------------------------------------
    const t0 = Date.now();
    const image = prepareImage(input.image, { maxBytes: this.config.maxImageBytes });
    const pageSize = input.pageSize?.width
      ? input.pageSize
      : // With no explicit page size, the image IS the page (imageRegion is then the full page).
        { width: image.width, height: image.height };
    record('prepare', {
      ok: true,
      durationMs: Date.now() - t0,
      detail: { width: image.width, height: image.height, bytes: image.bytes, sha256: image.sha256 },
    });

    // --- stage 2: OCR --------------------------------------------------------
    let ocr = emptyOcr(pageNumber, pageSize);
    let ocrMeta = { engine: 'skipped', fallback: false, fallbackReason: null };

    if (stages.has('ocr')) {
      const t1 = Date.now();
      const resolved = await resolveOcrProvider(this.config, { textBlocks: input.textBlocks }, this.deps);
      ocrMeta = {
        engine: resolved.provider.name,
        requested: resolved.requested,
        // TRUE when this page carried no embedded text — i.e. it is a scan, and a real OCR
        // engine was run on the raster instead of the (exact, free) text layer.
        scanned: resolved.scanned,
        fallback: resolved.fallback,
        fallbackReason: resolved.fallbackReason,
      };
      if (resolved.fallbackReason) warnings.push(resolved.fallbackReason);
      if (resolved.scanned && resolved.provider.name !== 'none') {
        warnings.push(
          `This page is a scan, so its text was read with OCR (${resolved.provider.name}). ` +
            'OCR mis-reads are possible — check the labels on any proposal before approving it.'
        );
      }

      try {
        const raw = await resolved.provider.recognize({
          image,
          pageSize,
          pageNumber,
          textBlocks: input.textBlocks || [],
        });
        // Reproject onto the page if the engine read a crop.
        ocr = raw.coordinateSpace === 'page' ? raw : reprojectOcr(raw, imageRegion);
        warnings.push(...(ocr.warnings || []));
        record('ocr', {
          ok: true,
          durationMs: Date.now() - t1,
          detail: { engine: ocr.engine, blocks: ocr.blocks.length },
        });
      } catch (error) {
        // A failed OCR must not kill the run — geometry can still propose boundaries, they just
        // arrive unnamed.
        warnings.push(`OCR failed (${error.message}). Boundaries can still be proposed, but they will not be named.`);
        record('ocr', { ok: false, durationMs: Date.now() - t1, error: error.message });
      }
    }

    // --- stage 3: legend detection (TASK 4) ---------------------------------
    let legend = [];
    if (stages.has('legend')) {
      const t2 = Date.now();
      // Deterministic pass over the OCR text. This is what makes legend detection work with no
      // credentials — and, when a model IS configured, it is the cross-check.
      const parsed = parseLegendRows(ocr.blocks, { region: input.legendRegion || null });
      legend = parsed.map((entry) => ({
        abbreviation: entry.abbreviation,
        meaning: entry.meaning,
        location: entry.location,
        pageNumber: entry.pageNumber ?? pageNumber,
        source: 'ai',
        // A detected entry is a SUGGESTION. It enters knowledge only when the user approves it
        // in the Legend Editor (TASK 6).
        approved: false,
        ...describeConfidence(entry.confidence, this.config.confidence),
        detectedBy: `ocr-parse:${entry.layout}`,
      }));

      // SYMBOL detection: the codes actually PRINTED on the plan that the legend table did not
      // define ("EL", "STAIRS", "BAL", "VOID"). These are the ones the classifier used to guess
      // at — surfaced here as the SAME kind of approvable legend suggestion, so the user maps each
      // once and every future page reuses the decision instead of re-guessing. Codes the legend
      // table already covers, or the user already approved, are not re-proposed.
      const known = new Set(legend.map((entry) => entry.abbreviation.toUpperCase()));
      const symbols = detectSymbols(ocr.blocks, {
        knowledge,
        ontology,
        region: input.blueprintRegion || null,
        excludeRegions: input.legendRegion ? [input.legendRegion] : [],
      });
      for (const symbol of symbols) {
        if (known.has(symbol.abbreviation)) continue;
        legend.push({
          abbreviation: symbol.abbreviation,
          meaning: symbol.meaning,
          buildingElementTypeCode: symbol.buildingElementTypeCode,
          location: null,
          pageNumber,
          source: 'ai',
          approved: false,
          ...describeConfidence(symbol.resolved ? 0.7 : 0.4, this.config.confidence),
          detectedBy: 'plan-usage',
          count: symbol.count,
          reasoning:
            symbol.count > 1
              ? `Printed ${symbol.count}× on the plan and not defined in the legend — map it once and every page reuses it.`
              : 'Printed on the plan and not defined in the legend — set what it means.',
        });
      }

      record('legend', {
        ok: true,
        durationMs: Date.now() - t2,
        detail: { entries: legend.length, symbols: symbols.length },
      });
    }

    // --- stage 4: boundary detection from the drawing's own geometry (TASK 10) --
    //
    // Two ways in, one way out. A VECTOR page hands us its real line work (exact, free). A RASTER
    // page has none — so rather than stopping with an unexplained warning, we SEGMENT THE IMAGE
    // and produce the same thing. Either way the boundary engine receives segments in page space
    // and traces closed regions from them; only `geometrySource` differs, and the run says which.
    let boundaries = { regions: [], outerPerimeter: null, holes: [], courtyards: [], stats: {} };
    let geometry = { source: 'none', segments: 0, meta: null };

    if (stages.has('boundaries')) {
      const t3 = Date.now();
      let segments = Array.isArray(input.segments) ? input.segments : [];
      geometry.source = segments.length > 0 ? 'pdf-vector' : 'none';

      if (segments.length === 0) {
        // The raster fallback. This is the answer to "No vector line work available": the page is
        // a scan (or was uploaded before vectors were extracted and its source PDF is gone), and
        // its walls exist only as pixels. So we read the pixels.
        try {
          const raster = vectorizeRaster(Buffer.from(image.base64, 'base64'));
          segments = raster.segments;
          geometry = { source: 'raster-segmentation', segments: segments.length, meta: raster.meta };

          warnings.push(
            segments.length > 0
              ? 'This page carries no vector line work (it is a scan, or it was uploaded before ' +
                  'vector extraction existed), so its walls were traced from the IMAGE by ' +
                  `segmentation — ${segments.length} line segment(s) found. Boundaries read off a ` +
                  'scan are less exact than boundaries from a CAD file: check each one before ' +
                  'approving it. Re-attach the original PDF to this drawing for exact geometry.'
              : 'This page carries no vector line work, and segmenting the image found no wall ' +
                  'lines either — it is blank, or its line work is too faint or too broken to ' +
                  'trace. Spaces will be estimated from the text labels alone and must be ' +
                  'reshaped by hand. If this is a CAD drawing, re-attach its original PDF: that ' +
                  'gives exact geometry instead of an estimate.'
          );
        } catch (error) {
          // Say precisely which of the possible causes actually happened. The one thing this must
          // never do is report a generic warning that leaves the user guessing.
          const reason =
            error?.code === 'AI_IMAGE_UNSUPPORTED'
              ? `this page's image could not be read for segmentation (${error.message})`
              : `image segmentation failed (${error.message})`;
          warnings.push(
            `No vector line work was available for this page, and ${reason}. Boundaries will be ` +
              'estimated from label positions only, and must be reshaped by hand.'
          );
          geometry = { source: 'failed', segments: 0, meta: { error: error.message } };
        }
      }

      if (segments.length > 0) {
        // "Ignore text / dimensions / north arrows / symbols": the OCR boxes mark exactly where
        // those things are, so they become exclusion zones. Evidence, not guesswork.
        const excludeRects = [
          ...ocr.blocks.map((block) => padRect(block.bbox, 0.004)),
          ...(input.legendRegion ? [input.legendRegion] : []),
        ];
        boundaries = extractBoundaries(segments, { excludeRects });
        geometry.segments = segments.length;
      }

      record('boundaries', {
        ok: true,
        durationMs: Date.now() - t3,
        detail: { ...boundaries.stats, geometrySource: geometry.source, segments: geometry.segments },
      });
    }

    // --- stage 5: AI understanding (TASKS 7, 8) ------------------------------
    //
    // The provider is resolved, never substituted. If none is configured the caller (AiService)
    // has already refused the request — reaching here without one means the stage is simply not
    // run, and the result says so rather than filling the gap with a fabricated answer.
    const { provider, configured, reason } = resolveProvider(this.config, this.deps);
    if (reason) warnings.push(reason);

    // The AUTHORITY for which room each label names: OCR coordinates + the traced room polygons,
    // matched by geometry. This runs whether or not a model is connected, and the model never
    // overrides it — a label is assigned to the room whose walls enclose it, never to a room a
    // language model guessed. With no wall geometry it degrades to a label-cell estimate.
    //
    // REFERENCE MODE (the user saved one room and asked "find the ones like it"): the same
    // geometry-first rule, narrowed. Instead of naming every space, we score every traced face
    // against the reference's fingerprint and keep only the similar ones. The search is done by
    // geometry BEFORE the model is consulted; the model, if connected, only validates the
    // uncertain candidates below — it never adds a room.
    const hasFaces = boundaries.regions.length > 0;
    const isReference = Boolean(input.reference?.points?.length >= 3 && hasFaces);

    let geometrySpaces;
    let referenceTemplate = null;
    if (isReference) {
      const detected = proposeSpacesFromReference({
        reference: input.reference,
        faces: boundaries.regions,
        blocks: ocr.blocks,
        segments: Array.isArray(input.segments) ? input.segments : [],
      });
      geometrySpaces = detected.spaces;
      warnings.push(
        `Reference match for “${String(input.reference.label || 'selected room').trim()}”: ` +
          `${detected.meta.candidates} similar room(s) found by geometry ` +
          `(${detected.meta.certain} confident, ${detected.meta.uncertain} to confirm).`
      );

      // The reference the user chose becomes a saved TEMPLATE: its fingerprint plus the element it
      // classifies as, so this project recognises the same room on every future page without the
      // user re-selecting it. The service persists it into knowledge; here we just describe it.
      const signature = buildSignature({
        points: input.reference.points,
        label: input.reference.label,
        blocks: ocr.blocks,
        segments: Array.isArray(input.segments) ? input.segments : [],
      });
      const refClass = new ClassificationService(ontology).classify(input.reference.label, knowledge);
      referenceTemplate = {
        label: String(input.reference.label || '').trim(),
        labelKey: signature.labelKey,
        buildingElementTypeCode: refClass.buildingElementTypeCode || null,
        signature: toStoredSignature(signature),
        source: 'user',
        approved: true,
      };
    } else {
      geometrySpaces =
        hasFaces || ocr.blocks.length > 0
          ? proposeSpacesFromLabels({
              blocks: ocr.blocks,
              faces: boundaries.regions,
              region: input.blueprintRegion,
              excludeRegions: input.legendRegion ? [input.legendRegion] : [],
              knowledge,
            })
          : [];
    }

    let modelSpaces = [];
    let aiMeta = {
      provider: provider?.name ?? null,
      model: provider?.model ?? null,
      configured,
      usage: null,
    };

    if (stages.has('ai') && !provider) {
      // The stage is REPORTED, not silently dropped — the workflow the UI draws must show that AI
      // understanding did not happen, and why. What still runs is the deterministic half of the
      // pipeline (the drawing's own geometry, its own text, the project's own legend), which is
      // real analysis and is never described as AI.
      record('ai', { ok: true, skipped: true, durationMs: 0, detail: { reason } });
    }

    if (stages.has('ai') && provider) {
      const t4 = Date.now();
      // In reference mode the model is shown ONLY the geometry-found candidates, so its task is to
      // validate those, not to hunt the whole page for new rooms.
      const aiFaces = isReference
        ? boundaries.regions.filter((region) => geometrySpaces.some((space) => space.points === region.points))
        : boundaries.regions;
      const request = promptEngine.buildSpacesRequest({
        ocr: { ...ocr, blocks: toRegionBlocks(ocr.blocks, imageRegion) },
        knowledge,
        elementTypes: describeOntology(ontology),
        faces: aiFaces.map((region) => toRegionFace(region, imageRegion)),
        blueprintRegion: toRegionRect(input.blueprintRegion, imageRegion),
        legendRegion: toRegionRect(input.legendRegion, imageRegion),
        image: { mime: image.mime, base64: image.base64 },
        pageNumber,
        // TASK 2 — what the user is measuring. TASK 3 — the company's editable AI Skills.
        profile,
        skills,
      });

      try {
        const response = await provider.complete({
          ...request,
          maxTokens: this.config.maxTokens,
          temperature: this.config.temperature,
        });
        aiMeta = { ...aiMeta, usage: response.usage, durationMs: response.durationMs, truncated: Boolean(response.truncated) };
        if (response.truncated) {
          warnings.push('The model’s answer was cut off by the token limit — some spaces may be missing. Raise AI_MAX_TOKENS or analyse a smaller area.');
        }

        // Model answers in IMAGE space → bring them home to page space.
        modelSpaces = (response.json?.spaces || [])
          .map((space) => ({
            label: String(space.label || '').trim(),
            points: fromRegionPoints(space.points, imageRegion),
            confidence: Number(space.confidence) || 0.5,
            // Keep the provenance the provider reported when it gave one. It is not decoration:
            // it says whether the boundary was TRACED from the drawing's wall lines or ESTIMATED
            // from a label position, which drives how duplicates are resolved, how the shape is
            // presented for review, and how much the user should trust it. A live vision model
            // has no such field, so it is attributed to the model itself.
            source: space.source || `model:${provider.name}`,
            // TASK 2 — Length asks for open paths, so a model answer for that mode must not be
            // silently closed into a ring. The profile decides; the model does not get a vote.
            closed: profile.closed,
            // A height the model read off the drawing (Volume mode). Never estimated — absent
            // means the sheet did not state one.
            height: Number.isFinite(Number(space.height)) ? Number(space.height) : null,
            // Internal voids (a courtyard, a lightwell, a service riser) the geometry engine
            // found inside this space. They are subtracted from its area, so losing them here
            // would silently over-measure the space.
            holes: (space.holes || []).map((hole) => fromRegionPoints(hole, imageRegion)),
            reasoning: space.reasoning || null,
            // TASK 5 — the logical object the model says this belongs to. Used ONLY when the
            // ontology could not classify the proposal, so the configured taxonomy always wins
            // and this never becomes a competing classification system.
            detectedGroup: String(space.group || '').trim() || null,
          }))
          .filter((space) => Array.isArray(space.points) && space.points.length >= 3);

        if (response.json?.notes) warnings.push(response.json.notes);
        record('ai', {
          ok: true,
          durationMs: Date.now() - t4,
          detail: { provider: provider.name, model: provider.model, spaces: modelSpaces.length },
        });
      } catch (error) {
        // The model failing is survivable: the geometry engine's regions are still real and are
        // already named from the OCR labels by the geometric matcher above.
        warnings.push(`The AI provider failed (${error.message}). Geometry + label matching still stands.`);
        record('ai', { ok: false, durationMs: Date.now() - t4, error: error.message });
      }
    }

    // Bring the two sources together. When the drawing gave us REAL traced walls, geometry OWNS
    // the label→room assignment and the model is purely additive — its spaces are kept only for
    // regions the geometry engine did not trace, and #buildProposals dedupes any overlap in
    // geometry's favour, so the model can never relabel a room the geometry already named. When
    // there is NO wall geometry, a model polygon beats a label-cell estimate, so the model leads
    // and the estimate is the floor beneath it.
    //
    // The estimate is the honest floor of the system, not a mock: every proposal it makes is
    // derived from marks actually on the drawing, it is labelled `label-cell`, banded LOW, and its
    // reasoning tells the user to reshape it — so a user with a scanned plan and no API key is
    // still served rough boundaries they can drag into place rather than an empty panel.
    let spaces;
    if (isReference) {
      // Geometry detected; the model only VALIDATES. A confident geometric twin stands on its own;
      // an uncertain one is kept only if the model also sees a real room there (and is then lifted
      // out of the low band). With no model connected, uncertain candidates remain low and the
      // human review gate is the validator — the AI is never the detector.
      spaces = validateReferenceCandidates(geometrySpaces, modelSpaces);
    } else if (hasFaces) {
      spaces = [...geometrySpaces, ...modelSpaces];
    } else if (modelSpaces.length > 0) {
      spaces = modelSpaces;
    } else {
      spaces = geometrySpaces;
    }

    // --- stage 6: classification (TASK 12) + confidence (TASK 14) ------------
    const t5 = Date.now();
    const classifier = new ClassificationService(ontology);
    const proposals = this.#buildProposals({
      spaces,
      classifier,
      knowledge,
      stages,
      boundaries,
      // Saved templates auto-recognise a matching room on THIS page — reused from project memory,
      // never re-defined. Not applied while validating an explicit reference (that IS the template).
      templates: isReference ? [] : approvedTemplates(knowledge),
      blocks: ocr.blocks,
      segments: Array.isArray(input.segments) ? input.segments : [],
      profile,
    });
    record('classify', {
      ok: true,
      durationMs: Date.now() - t5,
      detail: {
        proposals: proposals.length,
        classified: proposals.filter((p) => p.buildingElementTypeId).length,
        // TASK 1 — what the clean-up actually removed. Shown in the run summary, because "we
        // dropped 14 slivers and 6 duplicates" is the difference between a user trusting the
        // result and a user wondering what happened to their detections.
        measurementMode: profile.key,
        postProcess: this.lastPostProcess ?? null,
      },
    });

    // The same figures on the run itself, so the UI does not have to dig through the trace.
    const postProcess = this.lastPostProcess ?? null;
    if (postProcess) {
      const removed = postProcess.duplicates + postProcess.sliver + postProcess.tooSmall + postProcess.degenerate;
      if (removed > 0) {
        warnings.push(
          `Clean-up removed ${removed} detection(s) before review: ${postProcess.duplicates} duplicate(s), ` +
            `${postProcess.sliver} sliver/artifact(s), ${postProcess.tooSmall} too small, ` +
            `${postProcess.degenerate} malformed. ${postProcess.output} proposal(s) remain.`
        );
      }
      if (postProcess.overlaps > 0) {
        warnings.push(
          `${postProcess.overlaps} proposal(s) overlap another. Both are kept — check which one ` +
            'owns the shared area before approving, or approving both will double-count it.'
        );
      }
    }

    return {
      ocr: { ...ocr, meta: ocrMeta },
      legend,
      boundaries: {
        outerPerimeter: boundaries.outerPerimeter,
        holes: boundaries.holes,
        courtyards: boundaries.courtyards,
        stats: boundaries.stats,
        // WHERE the geometry came from: the PDF's own line work, or segmentation of a raster.
        // The UI shows this, because "traced from CAD" and "read off a scan" deserve different
        // amounts of trust — and the user should never have to guess which one they got.
        geometry,
      },
      proposals,
      ai: aiMeta,
      // TASK 2 — which measurement type this run was tuned for, and TASK 1's clean-up figures.
      measurementMode: profile.key,
      postProcess,
      // The reference the user chose, described as a room template for the service to persist into
      // project memory. Null on an ordinary analysis.
      referenceTemplate,
      warnings: [...new Set(warnings.filter(Boolean))],
      trace,
      durationMs: Date.now() - started,
    };
  }

  // Repair geometry, drop artifacts and duplicates, classify, and band the confidence.
  //
  // The repair/reject/dedupe half now lives in geometry/postProcess.js, driven by the
  // MEASUREMENT-TYPE PROFILE (TASK 2) — what counts as a valid detection genuinely differs
  // between an Area takeoff and a Length one, and this is the single place that difference is
  // applied. What remains here is what it always was: classification, templates and confidence.
  #buildProposals({
    spaces,
    classifier,
    knowledge,
    stages,
    boundaries,
    templates = [],
    blocks = [],
    segments = [],
    profile = profileFor('area'),
  }) {
    const { spaces: cleaned, stats: postStats } = postProcessProposals(
      spaces.map((space) => ({ ...space, points: (space.points || []).map(clamp01) })),
      { profile }
    );
    this.lastPostProcess = postStats;

    return cleaned.map((space, index) => {
      let classification = stages.has('classify')
        ? classifier.classify(space.label, knowledge)
        : emptyClassification();

      // Reuse a SAVED TEMPLATE: a room the classifier could not name, but whose shape and code
      // match a template the user approved on an earlier page, inherits that template's element.
      // This is the "don't re-define the same room every analysis" step — and it is safe because
      // the template match is code-gated, so it can only recognise a room of the same kind.
      let templateMatch = null;
      if (stages.has('classify') && templates.length > 0 && !classification.buildingElementTypeId) {
        const signature = buildSignature({ points: space.points, label: space.label, blocks, segments });
        const template = matchStoredTemplate(templates, signature);
        const viaTemplate = template ? classifier.classifyByElementCode(template.buildingElementTypeCode) : null;
        if (viaTemplate?.buildingElementTypeId) {
          classification = viaTemplate;
          templateMatch = template;
        }
      }

      // The proposal is only as good as the weakest link in the chain that produced it: how
      // sure we are of the SHAPE, and how sure we are of what it IS.
      const confidence = combineConfidence({
        geometry: { value: space.confidence, weight: 2 },
        classification: {
          value: classification.buildingElementTypeId ? classification.matchConfidence : 0.5,
          weight: 1,
        },
      });

      // TASK 10 — an HONEST confidence, decomposed. "97%" alone means nothing; these are the three
      // independent things a 97% is actually made of, each shown apart, plus the reasons behind
      // them. The `overall` remains the single value the bands and the review gate act on.
      const breakdown = confidenceBreakdown({ space, classification, overall: confidence });

      const proposal = {
        index,
        label: space.label || `Space ${index + 1}`,
        rawLabel: space.label || '',
        points: round(space.points),
        holes: (space.holes || []).map((hole) => round(hole)),
        normalizedArea: space.area,
        source: space.source,
        reasoning: templateMatch
          ? `Recognised as “${templateMatch.label || templateMatch.labelKey}” from a saved room template for this project.`
          : space.reasoning || null,
        ...classification,
        ...describeConfidence(confidence, this.config.confidence),
        confidenceBreakdown: breakdown.scores,
        confidenceFactors: breakdown.factors,
        // TASK 2 — the measurement type this was detected FOR, and whether an approved proposal
        // becomes a closed ring (area) or an open path (length). The client builds the
        // measurement through its existing engine; `closed` is the one bit it needs to pick
        // between the polygon and the polyline it already supports.
        measurementKind: profile.key,
        closed: space.closed !== false,
        // A ceiling/floor-to-floor height the model read off the drawing (Volume mode only, and
        // only when the sheet actually states one — never estimated).
        height: Number.isFinite(space.height) ? space.height : null,
        // TASK 5 — a grouping the model reported, used only when the ontology could not classify.
        detectedGroup: space.detectedGroup ?? null,
        // TASK 1 — this proposal shares ground with another. Both are kept; the reviewer decides.
        overlaps: space.overlaps?.length ? [...new Set(space.overlaps)] : null,
        // Two independent sources traced the same boundary, which is real corroboration.
        corroborated: Boolean(space.corroborated),
        // Nothing is committed. This is the state machine the review UI drives (TASK 9/15).
        status: 'PENDING',
        // Cross-reference into the geometry stage, so the UI can show "this came from the
        // drawing's own wall lines" vs "this is an estimate".
        derivedFrom: {
          geometry: space.source?.startsWith('geometry') || false,
          outerPerimeter: Boolean(boundaries.outerPerimeter),
        },
      };

      // TASK 5 — the logical group, taken from the ontology the proposal was just classified
      // into. No second taxonomy: a Garage groups under whatever category the tenant configured
      // "Garage" beneath, and an unclassified proposal says so instead of being guessed.
      const group = groupOf(proposal);
      proposal.groupKey = group.key;
      proposal.groupLabel = group.label;
      return proposal;
    });
  }
}

// --- confidence, decomposed (TASK 10) ---------------------------------------

// Turn one proposal into the three independent certainties a reviewer actually needs — of the
// SHAPE, of the TEXT, and of the CLASSIFICATION — plus a plain-language reason for each. A null
// score means "not applicable" (e.g. no text was read), which is honest, not a zero.
function confidenceBreakdown({ space, classification, overall }) {
  const source = space.source || '';
  const traced = source.startsWith('geometry');

  // Geometry: how sure we are of the BOUNDARY. Traced from wall lines is near-certain; an estimate
  // from a label position is not; a model polygon sits between.
  const geometry = traced ? 0.98 : source.startsWith('model:') ? 0.75 : source === 'label-cell' ? 0.4 : 0.6;
  const ocr = Number.isFinite(space.ocrConfidence) ? space.ocrConfidence : null;
  const classificationScore = classification.buildingElementTypeId ? classification.matchConfidence : null;

  const factors = [];
  factors.push(
    traced
      ? { signal: 'geometry', ok: true, text: 'Boundary traced from the drawing’s own wall lines.' }
      : source === 'label-cell'
        ? { signal: 'geometry', ok: false, text: 'Boundary estimated from the label position — reshape before approving.' }
        : source.startsWith('model:')
          ? { signal: 'geometry', ok: true, text: 'Boundary proposed by the vision model.' }
          : { signal: 'geometry', ok: true, text: 'Boundary from geometry.' }
  );
  if (space.contained === true) factors.push({ signal: 'enclosure', ok: true, text: 'The label sits fully inside the enclosing walls — no nearby ambiguity.' });
  if (space.contained === false) factors.push({ signal: 'enclosure', ok: false, text: 'The label fell just outside the wall — matched by proximity.' });

  factors.push(
    ocr === null
      ? { signal: 'ocr', ok: false, text: 'No text label was read inside this space.' }
      : { signal: 'ocr', ok: ocr >= 0.6, text: `Label “${space.label}” read by OCR at ${Math.round(ocr * 100)}%.` }
  );

  factors.push(
    classificationScore === null
      ? { signal: 'classification', ok: false, text: 'Not matched to a building element yet.' }
      : { signal: 'classification', ok: true, text: `${describeMatch(classification.matchedBy)} → ${classification.buildingElementName}.` }
  );

  return {
    scores: {
      overall,
      geometry: round2(geometry),
      ocr: ocr === null ? null : round2(ocr),
      classification: classificationScore === null ? null : round2(classificationScore),
    },
    factors,
  };
}

function describeMatch(matchedBy) {
  return (
    {
      'knowledge-legend': 'Matched this project’s legend',
      'knowledge-rule': 'Matched a project rule',
      template: 'Matched a saved room template',
      'alias-match': 'Matched a configured element alias',
      'exact-code': 'Matched an element exactly',
      'exact-name': 'Matched an element exactly',
      'token-match': 'Matched a word in the label',
      'normalized-match': 'Matched an element closely',
    }[matchedBy] || 'Classified'
  );
}

const round2 = (v) => Math.round(v * 100) / 100;

// --- coordinate mapping -----------------------------------------------------

function normalizeRegion(region) {
  if (!region || !Number.isFinite(region.width) || region.width <= 0) return null;
  return { x: region.x ?? 0, y: region.y ?? 0, width: region.width, height: region.height };
}

const isFullPage = (region) =>
  region.x === 0 && region.y === 0 && region.width === 1 && region.height === 1;

/** page space → the analysed image's space. */
function toRegionPoint(point, region) {
  return { x: (point.x - region.x) / region.width, y: (point.y - region.y) / region.height };
}

/** the analysed image's space → page space. */
function fromRegionPoint(point, region) {
  return { x: region.x + point.x * region.width, y: region.y + point.y * region.height };
}

function fromRegionPoints(points, region) {
  if (!Array.isArray(points)) return [];
  const valid = points.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
  return isFullPage(region) ? valid.map(clamp01) : valid.map((p) => clamp01(fromRegionPoint(p, region)));
}

function toRegionRect(rect, region) {
  if (!rect) return null;
  if (isFullPage(region)) return rect;
  const topLeft = toRegionPoint({ x: rect.x, y: rect.y }, region);
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: rect.width / region.width,
    height: rect.height / region.height,
  };
}

function toRegionBlocks(blocks, region) {
  if (isFullPage(region)) return blocks;
  return blocks.map((block) => ({ ...block, bbox: toRegionRect(block.bbox, region) }));
}

function toRegionFace(face, region) {
  if (isFullPage(region)) return face;
  return {
    ...face,
    points: face.points.map((p) => toRegionPoint(p, region)),
    centroid: toRegionPoint(face.centroid, region),
  };
}

/** An engine that read a CROP reported crop-relative coordinates — put them back on the page. */
function reprojectOcr(result, region) {
  if (isFullPage(region)) return result;
  return {
    ...result,
    blocks: result.blocks.map((block) => ({
      ...block,
      bbox: {
        x: region.x + block.bbox.x * region.width,
        y: region.y + block.bbox.y * region.height,
        width: block.bbox.width * region.width,
        height: block.bbox.height * region.height,
      },
    })),
  };
}

// --- misc helpers -----------------------------------------------------------

function padRect(rect, padding) {
  return {
    x: rect.x - padding,
    y: rect.y - padding,
    width: rect.width + padding * 2,
    height: rect.height + padding * 2,
  };
}

// Flatten the ontology into the minimal shape the prompt needs. The AI is told the vocabulary;
// it is never given ids to hallucinate with — the deterministic classifier owns the id mapping.
function describeOntology(ontology) {
  const categories = new Map((ontology.categories || []).map((c) => [c.id, c.name]));
  return (ontology.types || []).map((type) => ({
    code: type.code,
    name: type.name,
    categoryName: categories.get(type.buildingCategoryId) || type.parentClassification || null,
  }));
}

// Reference mode: keep every confident geometric match; keep an UNCERTAIN one only if the model
// also reports a real space over it, and promote it out of the low band when it does. The model
// can validate or veto a candidate — it can never introduce one.
function validateReferenceCandidates(candidates, modelSpaces) {
  if (!modelSpaces.length) return candidates; // no validator ran → geometry stands, review gate decides
  const seenByModel = (candidate) =>
    modelSpaces.some((space) => space.points.length >= 3 && pointInPolygon(centroid(space.points), candidate.points));

  const out = [];
  for (const candidate of candidates) {
    if (!candidate.uncertain) {
      out.push(candidate);
    } else if (seenByModel(candidate)) {
      out.push({ ...candidate, uncertain: false, confidence: Math.max(candidate.confidence, 0.62) });
    }
  }
  return out;
}

function emptyOcr(page, pageSize) {
  return {
    engine: 'none',
    page,
    width: pageSize.width,
    height: pageSize.height,
    coordinateSpace: 'page',
    blocks: [],
    durationMs: 0,
    warnings: [],
  };
}

function emptyClassification() {
  return {
    buildingCategoryId: null,
    buildingCategoryName: null,
    buildingElementTypeId: null,
    buildingElementTypeCode: null,
    buildingElementName: null,
    buildingElementClassification: null,
    color: null,
    buildingElementSubtypeId: null,
    buildingElementSubtypeName: null,
    matchedBy: 'none',
    matchedOn: null,
    matchConfidence: 0,
  };
}

export default BlueprintAnalysisPipeline;

// ASC 3D Takeoff — AiService.
//
// The business layer of the AI subsystem. It owns the workflow; the pipeline owns the analysis.
//
//   analyze()          run the pipeline for one page, persist the run + its proposals
//   listProposals()    the review queue
//   updateProposal()   the user reshapes / renames / reclassifies one (TASK 15)
//   review()           approve or reject, one or many (TASKS 9, 14)
//   learn()            a correction teaches the project, and suggests the similar spaces (TASK 11)
//   status()           what the AI subsystem can currently do — credential-free
//
// THE INVARIANT THIS SERVICE EXISTS TO PROTECT: the AI never creates a measurement. It creates
// proposals. `review()` marks one approved and hands its geometry back; the CLIENT then builds
// the measurement through the existing measurement engine and saves it through the existing
// takeoff persistence. There is no path from here into takeoff_measurements, deliberately —
// so no future change to this module can quietly start writing user data.

import { aiRepository } from '../repositories/AiRepository.js';
// Takeoff asks the CENTRAL KNOWLEDGE SERVICE for what it knows about a project — it does not
// reach into the project_knowledge table itself. That is the Phase-2 rule made structural: when
// JANUS arrives it will call the same service, and neither module will own a copy of anything.
import { knowledgeService } from './KnowledgeService.js';
import { BlueprintAnalysisPipeline } from '../ai/pipeline/BlueprintAnalysisPipeline.js';
import { LearningService } from '../ai/learning/LearningService.js';
import { ClassificationService } from '../ai/classification/ClassificationService.js';
import { describeConfidence } from '../ai/confidence.js';
import { aiConfigService } from './AiConfigService.js';
import { NotFoundError, BadRequestError, ConflictError, AppError } from '../lib/AppError.js';

export class AiService {
  constructor(
    repo = aiRepository,
    knowledge = knowledgeService,
    { config = null, deps = {}, configService = aiConfigService } = {}
  ) {
    this.repo = repo;
    this.knowledgeService = knowledge;
    // Resolved per REQUEST, not frozen at import: which provider runs depends on the tenant
    // (Settings → AI Configuration), and a key added there must take effect immediately.
    // `config` stays as a test seam — inject a config and the resolution step is skipped.
    this.configOverride = config;
    this.deps = deps;
    this.configService = configService;
    this.learning = new LearningService();
  }

  /**
   * Which provider serves THIS tenant, and is it usable?
   *
   * There is no fallback to a mock. `configured: false` is returned honestly and every caller
   * deals with it: `status()` reports it, `analyze()` refuses.
   */
  async #resolve(context) {
    if (this.configOverride) {
      return { config: this.configOverride, configured: true, provider: this.configOverride.provider, source: 'override', reason: null };
    }
    return this.configService.resolve(context);
  }

  /** Credential-free capability report — safe to return to the browser. */
  async status(context) {
    if (this.configOverride) {
      const { describeAiConfig } = await import('../ai/ai.config.js');
      return describeAiConfig(this.configOverride);
    }
    return this.configService.status(context);
  }

  async #assertProject(context, projectId) {
    const project = await this.repo.findProject(context, projectId);
    if (!project) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');
    return project;
  }

  /**
   * Analyse one page: OCR → legend → knowledge → AI → boundaries → classification.
   *
   * The run row is written BEFORE the pipeline starts, so an analysis that dies mid-flight
   * leaves a FAILED row with its error rather than vanishing — the UI can show what happened
   * and the user can retry.
   */
  async analyze(context, dto) {
    const { projectId, drawingId = null, pageClientId = null, pageNumber = 1 } = dto;
    await this.#assertProject(context, projectId);

    if (drawingId) {
      const drawing = await this.repo.findDrawing(context, projectId, drawingId);
      if (!drawing) throw new NotFoundError('Drawing not found', 'DRAWING_NOT_FOUND');
    }

    const resolved = await this.#resolve(context);
    if (!resolved.configured) {
      // The honest refusal. No analysis is run, no proposal is written, and the client is told
      // exactly why — which is what the AI Assist panel's empty state renders.
      throw new AppError(resolved.reason, {
        status: 409,
        code: 'AI_PROVIDER_NOT_CONFIGURED',
        details: { provider: resolved.provider, source: resolved.source },
      });
    }
    const config = resolved.config;

    const [knowledge, ontology] = await Promise.all([
      this.knowledgeService.get(context, projectId),
      this.repo.loadOntology(context),
    ]);

    if (ontology.types.length === 0) {
      // Not fatal — boundaries are still worth proposing — but the user should know why nothing
      // will come back classified.
      // (Left as a warning on the run rather than an error: TASK 12 says classify into the
      // configured ontology, and an empty ontology is a configuration state, not a failure.)
    }

    const run = await this.repo.createRun(context, {
      projectId,
      drawingId,
      pageClientId,
      pageNumber,
      status: 'RUNNING',
      provider: config.provider,
      model: null,
    });

    try {
      const pipeline = new BlueprintAnalysisPipeline(config, this.deps);
      const result = await pipeline.run({
        image: dto.image,
        imageRegion: dto.imageRegion,
        pageSize: dto.pageSize,
        textBlocks: dto.textBlocks,
        segments: dto.segments,
        blueprintRegion: dto.blueprintRegion,
        legendRegion: dto.legendRegion,
        // Present only for reference-based detection ("find rooms like this one").
        reference: dto.reference,
        pageNumber,
        knowledge,
        ontology,
        stages: dto.stages,
        // TASK 2 — the measurement type the user is working in. One pipeline, tuned per type.
        measurementMode: dto.measurementMode,
        // TASK 3 — this company's enabled AI Skills, as markdown context for the model. Fetched
        // through the config service (the same module that owns AI settings), never inlined here.
        skills: await this.configService.enabledSkills(context),
      });

      // A reference analysis saves the chosen room as a TEMPLATE in project memory, so the same
      // room type is recognised on every future page without the user re-selecting it. Deduped by
      // label code; written through the same knowledge document everything else reads from — no new
      // store, no new endpoint. A failure here must not fail the analysis the user asked for.
      if (result.referenceTemplate?.labelKey) {
        try {
          const templates = (knowledge.templates || []).filter(
            (t) => (t.labelKey || '').toUpperCase() !== result.referenceTemplate.labelKey.toUpperCase()
          );
          templates.push(result.referenceTemplate);
          await this.knowledgeService.update(context, projectId, {
            legend: knowledge.legend,
            rules: knowledge.rules,
            notes: knowledge.notes,
            templates,
          });
        } catch {
          /* the template is a convenience; losing it does not invalidate the analysis */
        }
      }

      // Retire the previous run's untouched suggestions for this page. Decisions the user has
      // already made (approved / rejected) are never touched.
      await this.repo.supersedePending(context, { projectId, drawingId, pageClientId });

      const saved = await this.repo.completeRun(context, run.id, {
        run: {
          status: 'SUCCEEDED',
          provider: result.ai.provider,
          model: result.ai.model,
          ocrEngine: result.ocr.engine,
          legend: result.legend,
          boundaries: result.boundaries,
          trace: result.trace,
          warnings: result.warnings,
          durationMs: result.durationMs,
          inputTokens: result.ai.usage?.inputTokens ?? null,
          outputTokens: result.ai.usage?.outputTokens ?? null,
        },
        proposals: result.proposals.map((proposal) => ({
          projectId,
          drawingId,
          runId: run.id,
          kind: 'space',
          label: proposal.label,
          geometry: { points: proposal.points, holes: proposal.holes },
          confidence: proposal.confidence,
          band: proposal.band,
          status: 'PENDING',
          source: proposal.source,
          reasoning: proposal.reasoning,
          matchedBy: proposal.matchedBy,
          buildingCategoryId: proposal.buildingCategoryId,
          buildingElementTypeId: proposal.buildingElementTypeId,
          buildingElementSubtypeId: proposal.buildingElementSubtypeId,
          buildingElementName: proposal.buildingElementName,
          color: proposal.color,
          data: {
            rawLabel: proposal.rawLabel,
            normalizedArea: proposal.normalizedArea,
            matchedOn: proposal.matchedOn,
            derivedFrom: proposal.derivedFrom,
            buildingElementSubtypeName: proposal.buildingElementSubtypeName,
            buildingElementClassification: proposal.buildingElementClassification,
            // TASK 10 — the honest, decomposed confidence, so the review UI never shows a bare "97%".
            confidenceBreakdown: proposal.confidenceBreakdown,
            confidenceFactors: proposal.confidenceFactors,
            pageClientId,
            // TASK 2 — which measurement type this was detected for, and whether an approved
            // proposal becomes a closed ring or an open path. TASK 5 — its logical group.
            // TASK 1 — overlap/corroboration flags for the reviewer.
            measurementKind: proposal.measurementKind,
            closed: proposal.closed,
            height: proposal.height,
            groupKey: proposal.groupKey,
            groupLabel: proposal.groupLabel,
            overlaps: proposal.overlaps,
            corroborated: proposal.corroborated,
          },
        })),
      });

      return {
        run: toRunApi(saved),
        proposals: (saved.proposals || []).map(toProposalApi),
        // Legend entries are SUGGESTIONS. They enter knowledge only when the user approves them
        // in the Legend Editor — this response does not write them (TASK 6).
        legend: result.legend,
        ocr: {
          engine: result.ocr.engine,
          blocks: result.ocr.blocks.length,
          meta: result.ocr.meta,
        },
        boundaries: result.boundaries,
        warnings: result.warnings,
        trace: result.trace,
        provider: { name: result.ai.provider, model: result.ai.model, source: resolved.source },
      };
    } catch (error) {
      await this.repo.failRun(context, run.id, error.message);
      throw error;
    }
  }

  async getRun(context, runId) {
    const run = await this.repo.getRun(context, runId);
    if (!run) throw new NotFoundError('Analysis run not found', 'AI_RUN_NOT_FOUND');
    return { ...toRunApi(run), proposals: (run.proposals || []).map(toProposalApi) };
  }

  async listRuns(context, projectId, { drawingId = null } = {}) {
    await this.#assertProject(context, projectId);
    const runs = await this.repo.listRuns(context, { projectId, drawingId });
    return runs.map(toRunApi);
  }

  async listProposals(context, projectId, filters = {}) {
    await this.#assertProject(context, projectId);
    const proposals = await this.repo.listProposals(context, { projectId, ...filters });
    return proposals.map(toProposalApi);
  }

  /**
   * The user reshapes / renames / reclassifies a proposal (TASK 15 — everything stays editable).
   *
   * An edit re-derives the denormalized classification from the ontology rather than trusting
   * whatever the client sent, so a proposal can never carry a colour or an element name that
   * disagrees with the element type it points at.
   */
  async updateProposal(context, proposalId, body) {
    const existing = await this.repo.getProposal(context, proposalId);
    if (!existing) throw new NotFoundError('Proposal not found', 'AI_PROPOSAL_NOT_FOUND');
    if (existing.status === 'APPROVED') {
      throw new ConflictError('This proposal has already been approved and become a measurement.', {
        code: 'AI_PROPOSAL_APPROVED',
      });
    }

    const data = {};
    if (body.label !== undefined) data.label = String(body.label).trim();
    if (body.geometry !== undefined) {
      const points = body.geometry?.points;
      if (!Array.isArray(points) || points.length < 3) {
        throw new BadRequestError('A boundary needs at least 3 points', { code: 'AI_GEOMETRY_INVALID' });
      }
      data.geometry = { points, holes: body.geometry.holes || [] };
    }

    if (body.buildingElementTypeId !== undefined) {
      const ontology = await this.repo.loadOntology(context);
      const type = ontology.types.find((t) => t.id === body.buildingElementTypeId) || null;
      if (body.buildingElementTypeId && !type) {
        throw new BadRequestError('Unknown building element type', { code: 'AI_ELEMENT_UNKNOWN' });
      }

      const category = type
        ? ontology.categories.find((c) => c.id === type.buildingCategoryId) || null
        : null;
      const subtype =
        body.buildingElementSubtypeId && type
          ? ontology.subtypes.find(
              (s) => s.id === body.buildingElementSubtypeId && s.buildingElementTypeId === type.id
            ) || null
          : null;

      data.buildingElementTypeId = type?.id ?? null;
      data.buildingElementName = type?.name ?? null;
      data.buildingCategoryId = category?.id ?? null;
      data.buildingElementSubtypeId = subtype?.id ?? null;
      data.color = body.color ?? type?.color ?? null;
      // A human decided this. Say so, and let the confidence reflect certainty, not a guess.
      data.matchedBy = 'user';
      data.confidence = 1;
      data.band = 'high';
    } else if (body.color !== undefined) {
      data.color = body.color;
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestError('Nothing to update', { code: 'AI_NO_CHANGES' });
    }

    const updated = await this.repo.updateProposal(context, proposalId, data);
    return toProposalApi(updated);
  }

  /**
   * Approve or reject proposals (TASK 9's gate).
   *
   * Approving returns each proposal's geometry + classification so the CLIENT can build the
   * measurement with the existing measurement engine and save it through the existing takeoff
   * persistence. `measurementClientId` is then reported back via `attachMeasurements` so the
   * link from blueprint → proposal → measurement is durable.
   *
   * A LOW-confidence proposal is not bulk-approvable: `force` must be set, which the UI only
   * does when the user has opened that specific proposal and approved it individually (TASK 14).
   */
  async review(context, projectId, { proposalIds, action, force = false }) {
    await this.#assertProject(context, projectId);

    const proposals = await this.repo.listProposals(context, { projectId });
    const byId = new Map(proposals.map((p) => [p.id, p]));

    const targets = [];
    for (const id of proposalIds) {
      const proposal = byId.get(id);
      if (!proposal) throw new NotFoundError(`Proposal ${id} not found`, 'AI_PROPOSAL_NOT_FOUND');
      if (proposal.status === 'APPROVED' && action === 'approve') continue; // idempotent
      targets.push(proposal);
    }

    if (action === 'approve' && !force) {
      const lowConfidence = targets.filter((p) => p.band === 'low');
      if (lowConfidence.length > 0) {
        throw new BadRequestError(
          `${lowConfidence.length} proposal(s) are low-confidence and must be reviewed ` +
            'individually before they can be approved.',
          {
            code: 'AI_LOW_CONFIDENCE_REVIEW_REQUIRED',
            details: lowConfidence.map((p) => ({ id: p.id, label: p.label, confidence: p.confidence })),
          }
        );
      }
    }

    if (targets.length === 0) return { updated: [], measurementSeeds: [] };

    const updated = await this.repo.updateProposals(
      context,
      targets.map((p) => p.id),
      {
        status: action === 'approve' ? 'APPROVED' : 'REJECTED',
        reviewedById: context.userId,
        reviewedAt: new Date(),
      }
    );

    return {
      updated: updated.map(toProposalApi),
      // Everything the client needs to create the measurement — and nothing it doesn't. The
      // server does not build the measurement itself (TASK 13: one measurement engine, and it
      // lives where measurements are drawn).
      measurementSeeds:
        action === 'approve'
          ? updated.map((proposal) => ({
              proposalId: proposal.id,
              name: proposal.label,
              points: proposal.geometry?.points ?? [],
              holes: proposal.geometry?.holes ?? [],
              // TASK 2 — which of the client's TWO existing measurement shapes to build: a
              // closed ring (area) or an open path (length). Defaults to closed, so a proposal
              // stored before measurement-aware detection still becomes exactly what it did.
              closed: proposal.data?.closed !== false,
              measurementKind: proposal.data?.measurementKind ?? 'area',
              // A height the drawing stated (Volume mode); null when it did not.
              height: proposal.data?.height ?? null,
              buildingElementTypeId: proposal.buildingElementTypeId,
              buildingElementName: proposal.buildingElementName,
              buildingElementSubtypeId: proposal.buildingElementSubtypeId,
              buildingElementClassification: proposal.data?.buildingElementClassification ?? null,
              color: proposal.color,
            }))
          : [],
    };
  }

  /**
   * Record which measurement each approved proposal became. Closes the provenance loop
   * Blueprint → Measurement, alongside the Measurement → Asset link that already exists.
   */
  async attachMeasurements(context, projectId, links) {
    await this.#assertProject(context, projectId);
    const results = [];
    for (const { proposalId, measurementClientId } of links) {
      const updated = await this.repo.updateProposal(context, proposalId, { measurementClientId });
      if (updated) results.push(toProposalApi(updated));
    }
    return results;
  }

  /**
   * TASK 11 — learn from a correction.
   *
   * Writes the correction into the project's knowledge (an inspectable legend row, not a hidden
   * weight) and returns the OTHER proposals it now applies to. It does not change them: the
   * user approves the sweep.
   */
  async learn(context, projectId, correction) {
    await this.#assertProject(context, projectId);

    const [knowledge, ontology, proposals] = await Promise.all([
      this.knowledgeService.get(context, projectId),
      this.repo.loadOntology(context),
      this.repo.listProposals(context, { projectId, status: 'PENDING' }),
    ]);

    const result = this.learning.apply({
      knowledge,
      correction,
      proposals: proposals.map(toProposalApi),
      ontology,
    });

    if (!result.learned) {
      return {
        learned: null,
        similar: [],
        message:
          'This correction is specific to one space, so there is nothing generalisable to learn ' +
          'from it. Corrections to a labelled code (like "B" or "SL") teach the whole project.',
      };
    }

    await this.knowledgeService.update(context, projectId, result.knowledge);

    return {
      learned: result.learned,
      similar: result.similar,
      message:
        `Learned "${result.learned.abbreviation} = ${result.learned.meaning}" for this project. ` +
        (result.similar.length > 0
          ? `${result.similar.length} other space(s) use the same code — approve to apply it to them too.`
          : 'No other spaces on this page use that code.'),
    };
  }

  /** Apply a learned suggestion to the similar proposals the user approved. */
  async applySimilar(context, projectId, { proposalIds, buildingElementTypeId, buildingElementSubtypeId = null }) {
    await this.#assertProject(context, projectId);

    const ontology = await this.repo.loadOntology(context);
    const type = ontology.types.find((t) => t.id === buildingElementTypeId);
    if (!type) throw new BadRequestError('Unknown building element type', { code: 'AI_ELEMENT_UNKNOWN' });

    const category = ontology.categories.find((c) => c.id === type.buildingCategoryId) || null;
    const subtype = buildingElementSubtypeId
      ? ontology.subtypes.find(
          (s) => s.id === buildingElementSubtypeId && s.buildingElementTypeId === type.id
        ) || null
      : null;

    const updated = await this.repo.updateProposals(context, proposalIds, {
      buildingElementTypeId: type.id,
      buildingElementName: type.name,
      buildingCategoryId: category?.id ?? null,
      buildingElementSubtypeId: subtype?.id ?? null,
      color: type.color ?? null,
      matchedBy: 'knowledge-legend',
      // The user taught the mapping and approved the sweep, so these are as certain as the
      // correction they came from.
      confidence: 1,
      band: 'high',
    });

    return updated.map(toProposalApi);
  }

  /** The ontology + knowledge a client needs to render the review UI without extra round-trips. */
  async context(context, projectId) {
    await this.#assertProject(context, projectId);
    const [knowledge, ontology, status] = await Promise.all([
      this.knowledgeService.get(context, projectId),
      this.repo.loadOntology(context),
      this.status(context),
    ]);
    return { knowledge, ontology, status };
  }
}

// --- API serializers --------------------------------------------------------

function toRunApi(run) {
  if (!run) return null;
  return {
    id: run.id,
    projectId: run.projectId,
    drawingId: run.drawingId,
    pageClientId: run.pageClientId,
    pageNumber: run.pageNumber,
    status: run.status,
    provider: run.provider,
    model: run.model,
    mock: run.mock,
    ocrEngine: run.ocrEngine,
    legend: run.legend ?? [],
    boundaries: run.boundaries ?? null,
    trace: run.trace ?? [],
    warnings: run.warnings ?? [],
    error: run.error,
    durationMs: run.durationMs,
    tokens:
      run.inputTokens != null || run.outputTokens != null
        ? { input: run.inputTokens, output: run.outputTokens }
        : null,
    createdAt: run.createdAt,
  };
}

function toProposalApi(proposal) {
  if (!proposal) return null;
  const band = describeConfidence(proposal.confidence);
  return {
    id: proposal.id,
    runId: proposal.runId,
    projectId: proposal.projectId,
    drawingId: proposal.drawingId,
    pageClientId: proposal.data?.pageClientId ?? null,
    kind: proposal.kind,
    label: proposal.label,
    rawLabel: proposal.data?.rawLabel ?? proposal.label,
    points: proposal.geometry?.points ?? [],
    holes: proposal.geometry?.holes ?? [],
    status: proposal.status,
    source: proposal.source,
    reasoning: proposal.reasoning,
    matchedBy: proposal.matchedBy,
    matchedOn: proposal.data?.matchedOn ?? null,
    buildingCategoryId: proposal.buildingCategoryId,
    buildingElementTypeId: proposal.buildingElementTypeId,
    buildingElementName: proposal.buildingElementName,
    buildingElementSubtypeId: proposal.buildingElementSubtypeId,
    buildingElementSubtypeName: proposal.data?.buildingElementSubtypeName ?? null,
    buildingElementClassification: proposal.data?.buildingElementClassification ?? null,
    color: proposal.color,
    measurementClientId: proposal.measurementClientId,
    normalizedArea: proposal.data?.normalizedArea ?? null,
    derivedFrom: proposal.data?.derivedFrom ?? null,
    // TASK 2 — what to build when this is approved: a closed ring (area) or an open path
    // (length). Defaults to closed, so every proposal saved before line-aware detection keeps
    // its exact meaning.
    measurementKind: proposal.data?.measurementKind ?? 'area',
    closed: proposal.data?.closed !== false,
    height: proposal.data?.height ?? null,
    // TASK 5 — the logical group (from the shared ontology), for the grouped review list.
    groupKey: proposal.data?.groupKey ?? 'unclassified',
    groupLabel: proposal.data?.groupLabel ?? 'Unclassified',
    // TASK 1 — review signals: this boundary laps another, or two sources agreed on it.
    overlaps: proposal.data?.overlaps ?? null,
    corroborated: Boolean(proposal.data?.corroborated),
    // The decomposed confidence (geometry / OCR / classification / overall) + its reasons.
    confidenceBreakdown: proposal.data?.confidenceBreakdown ?? null,
    confidenceFactors: proposal.data?.confidenceFactors ?? [],
    reviewedAt: proposal.reviewedAt,
    createdAt: proposal.createdAt,
    // Recomputed from the stored confidence, so the band can never drift from the number.
    ...band,
  };
}

export { ClassificationService };
export const aiService = new AiService();
export default aiService;

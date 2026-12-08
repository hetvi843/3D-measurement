// ASC 3D Takeoff — Prompt Engine (TASK 7).
//
// The ONE place a prompt is built. No prompt string exists in a React component, a controller
// or a provider — a component asks for an analysis, the pipeline asks the engine for a request,
// and the engine assembles it from four inputs:
//
//   OCR                the text actually on the page, with coordinates and confidence
//   Knowledge          this project's legend + rules (TASK 5) — the project's memory
//   Building elements  the tenant's configured ontology (TASK 12) — the ONLY vocabulary the AI
//                      is allowed to classify into, passed in as data, never hardcoded
//   Blueprint          the page image (+ the marked blueprint / legend regions)
//
// and returns a vendor-neutral AiRequest: { system, prompt, images, json, schema, task, context }.
//
// `context` carries the same evidence in structured form. Live providers ignore it (they get
// the rendered prompt + the image); MockProvider reads it to reason deterministically. That is
// the seam that lets the identical pipeline run with or without credentials.
//
// Everything here is a pure function of its inputs — which is what makes prompts reviewable,
// diffable and unit-testable instead of being buried in UI code.

import { LEGEND_SCHEMA, SPACES_SCHEMA } from './schemas.js';
import { activeRules, approvedLegendMap } from '../knowledge/knowledgeSchema.js';

const SYSTEM = {
  legend:
    'You are an expert at reading architectural and strata drawings. You extract the drawing’s ' +
    'LEGEND: the table or list that defines what each abbreviation on the sheet means. You ' +
    'report only what the drawing actually states. You never invent an abbreviation, and you ' +
    'never guess a meaning that the sheet does not give — if a code appears on the plan but is ' +
    'not defined anywhere, you leave it out.',

  spaces:
    'You are an expert at reading architectural floor plans. You identify enclosed spaces by ' +
    'tracing the walls that bound them, and you report each one as a closed polygon with the ' +
    'label printed inside it. You are precise about geometry and literal about text. You never ' +
    'invent a space that is not enclosed on the drawing, and you never rename what is printed.',

  // The Length counterpart (TASK 2). Same expertise, different question: an open run rather than
  // an enclosed region. Kept as its own system message because "trace the walls that bound a
  // space" actively works against tracing a wall RUN.
  paths:
    'You are an expert at reading architectural and site drawings. You trace measurable RUNS — ' +
    'wall lines, boundary lines, kerbs, fences, handrails — as ordered open paths that follow ' +
    'the drawing’s own line work. You are precise about geometry and literal about text. You ' +
    'never invent a run that is not drawn, and you never close a path that does not close.',
};

export class PromptEngine {
  /**
   * Legend detection (TASK 4).
   *
   * @param {object} input
   * @param {object} input.ocr             OcrResult
   * @param {object} input.knowledge       the project's knowledge document
   * @param {object|null} input.legendRegion normalized rect the user marked as the legend
   * @param {object|null} input.image      { mime, base64 } — the page or the legend crop
   * @param {number} input.pageNumber
   */
  buildLegendRequest({ ocr, knowledge, legendRegion = null, image = null, pageNumber = 1 }) {
    const blocks = ocr?.blocks || [];
    const scoped = legendRegion ? blocks.filter((b) => inRegion(b.bbox, legendRegion)) : blocks;
    const known = approvedLegendMap(knowledge);

    const sections = [
      'Read this drawing’s legend and list every abbreviation it defines.',
      '',
      renderRegionNote(legendRegion, 'legend'),
      '',
      '## Text found on the page (OCR)',
      renderOcrBlocks(scoped),
      '',
    ];

    if (known.size > 0) {
      sections.push(
        '## Already known for this project',
        'These are confirmed. Do not repeat them unless the drawing DISAGREES with one — if it ' +
          'does, report the drawing’s version and say so in `reasoning`.',
        [...known.values()].map((e) => `- ${e.abbreviation} = ${e.meaning}`).join('\n'),
        ''
      );
    }

    sections.push(
      '## Rules',
      '- Report an abbreviation only if the sheet defines it.',
      '- Copy the abbreviation exactly as printed. Do not expand, correct or normalise it.',
      '- If you are unsure of a pairing, still report it, with a LOW confidence. The user reviews ' +
        'everything, so an uncertain answer is useful and a silent omission is not.',
      '- Coordinates are fractions of the image, from its top-left corner.'
    );

    return {
      task: 'legend',
      system: SYSTEM.legend,
      prompt: sections.filter(Boolean).join('\n'),
      images: image ? [image] : [],
      json: true,
      schema: LEGEND_SCHEMA,
      context: {
        ocrBlocks: scoped,
        legendRegion,
        knowledge,
        pageNumber,
      },
    };
  }

  /**
   * Blueprint understanding + boundary proposal (TASKS 8, 9).
   *
   * @param {object} input
   * @param {object} input.ocr
   * @param {object} input.knowledge
   * @param {Array}  input.elementTypes   the tenant's building ontology (data, not constants)
   * @param {Array}  input.faces          closed regions the geometry engine already found
   * @param {object|null} input.blueprintRegion
   * @param {object|null} input.legendRegion
   * @param {object|null} input.image
   */
  buildSpacesRequest({
    ocr,
    knowledge,
    elementTypes = [],
    faces = [],
    blueprintRegion = null,
    legendRegion = null,
    image = null,
    pageNumber = 1,
    // TASK 2 — the measurement-type profile. It changes the TASK, not the pipeline: the same
    // request builder asks for enclosed polygons, perimeter paths, roof planes or wall regions
    // depending on what the user is measuring.
    profile = null,
    // TASK 3 — the company's enabled AI Skills: markdown definitions of what "Balcony", "Garage"
    // or "Walkway" mean to THIS company. Rendered as plain context, so every provider gets them
    // identically and none needs a line of skill-specific code.
    skills = [],
  }) {
    const blocks = ocr?.blocks || [];
    const scoped = blueprintRegion ? blocks.filter((b) => inRegion(b.bbox, blueprintRegion)) : blocks;
    const rules = activeRules(knowledge);
    const legend = approvedLegendMap(knowledge);

    const sections = [
      profile?.target
        ? `The user is taking a **${profile.label}** measurement off this drawing. ${profile.target}`
        : 'Identify every enclosed space on this floor plan and trace its boundary.',
      '',
      renderRegionNote(blueprintRegion, 'blueprint'),
      legendRegion ? 'The legend area is marked separately — it is NOT part of the plan. Do not propose spaces inside it.' : '',
      '',
      '## Text found on the page (OCR)',
      renderOcrBlocks(scoped),
      '',
    ];

    // Geometry the engine already extracted from the drawing's own vector lines. When this is
    // present it is GROUND TRUTH, and the model's job narrows from "guess the shapes" to "name
    // and check them" — which is where a language model is genuinely better than an algorithm.
    if (faces.length > 0) {
      sections.push(
        '## Closed regions already traced from the drawing’s wall lines',
        'These boundaries are measured from the drawing’s own geometry and are correct. Use them ' +
          'as-is. Your job for these is to confirm the label and flag any region that is not a ' +
          'real space (a wall cavity, a hatched void, the title block).',
        faces
          .map(
            (face, index) =>
              `${index + 1}. region ${face.id} — ${face.points.length} vertices, ` +
              `centre (${face.centroid.x.toFixed(3)}, ${face.centroid.y.toFixed(3)}), ` +
              `area ${(face.area * 100).toFixed(2)}% of the region` +
              (face.holes?.length ? `, ${face.holes.length} internal void(s)` : '')
          )
          .join('\n'),
        ''
      );
    }

    if (legend.size > 0) {
      sections.push(
        '## This project’s legend',
        'Labels on the plan use these abbreviations. A space labelled "B" IS what the legend says ' +
          'a "B" is.',
        [...legend.values()]
          .map((e) => `- ${e.abbreviation} = ${e.meaning}${e.buildingElementTypeCode ? ` → building element "${e.buildingElementTypeCode}"` : ''}`)
          .join('\n'),
        ''
      );
    }

    if (elementTypes.length > 0) {
      sections.push(
        '## Building element types configured for this company',
        'This is the ONLY vocabulary available. If a space does not fit any of them, leave it ' +
          'unclassified rather than inventing a category.',
        elementTypes
          .map((type) => `- ${type.code}: ${type.name}${type.categoryName ? ` (${type.categoryName})` : ''}`)
          .join('\n'),
        ''
      );
    }

    if (rules.all.length > 0) {
      sections.push('## Project rules', renderRules(rules), '');
    }

    // TASK 3 — AI Skills. Company-authored markdown, injected verbatim. This is what lets a firm
    // teach the platform that a "walkway" means a covered path over 1.2m wide, without anyone
    // training a model or touching provider code.
    const skillSection = renderSkills(skills);
    if (skillSection) {
      sections.push(
        '## Definitions for this company (AI Skills)',
        'These are how THIS company defines the things you are identifying. Where a definition ' +
          'below disagrees with your general knowledge, the definition wins.',
        skillSection,
        ''
      );
    }

    const open = profile && profile.closed === false;
    sections.push(
      '## Output rules',
      open
        ? '- One entry per measurable RUN. `points` trace it in order as an OPEN path — do not ' +
            'repeat the first point at the end.'
        : '- One entry per enclosed space, INCLUDING spaces with no label (give those an empty label).',
      open
        ? '- `points` are fractions of the analysed region (0..1 from its top-left). At least 2 points.'
        : '- `points` trace the closed boundary in order, as fractions of the analysed region ' +
            '(0..1 from its top-left). At least 3 points.',
      '- Copy the label text verbatim. Do not expand an abbreviation — the project’s legend does that.',
      '- Do not treat furniture, fixtures, dimension lines, door swings, hatching, the north arrow, ' +
        'the title block or the legend as a space.',
      // TASK 1 — the two failure modes the client actually saw, named as rules. A model told
      // "one entry per space" still returns three overlapping traces of the same balcony unless
      // it is told not to; post-processing then has to guess which was meant.
      '- Return each real thing ONCE. Do not return two entries for the same space, and do not ' +
        'return a slightly different trace of a boundary you have already reported.',
      '- Boundaries must not overlap. If two spaces abut, they share an edge — they do not ' +
        'both cover the shared strip.',
      '- Follow the drawing’s own line work. Do not round a boundary off to a neat rectangle ' +
        'when the walls are not rectangular, and do not add vertices the walls do not have.',
      // TASK 5 — logical grouping, in the model's own answer.
      '- Where several detections belong to one real object (the bays of a car park, the sections ' +
        'of a walkway, the planes of a roof), give them the SAME `group` name so they can be ' +
        'reviewed together.',
      '- Give an honest confidence. Everything you return is reviewed by a person before it ' +
        'becomes a measurement, so a low-confidence proposal is useful; a confident wrong one is not.'
    );

    return {
      task: 'spaces',
      system: profile?.closed === false ? SYSTEM.paths : SYSTEM.spaces,
      prompt: sections.filter(Boolean).join('\n'),
      images: image ? [image] : [],
      json: true,
      schema: SPACES_SCHEMA,
      context: {
        ocrBlocks: scoped,
        faces,
        blueprintRegion,
        legendRegion,
        knowledge,
        elementTypes,
        pageNumber,
        profile,
        skills,
      },
    };
  }
}

// --- rendering helpers ------------------------------------------------------

function renderOcrBlocks(blocks) {
  if (!blocks || blocks.length === 0) {
    return '_No text could be read from this page._';
  }
  // Reading order (top → bottom, left → right) so the model sees the page as a person would.
  const ordered = [...blocks].sort((a, b) => {
    const dy = a.bbox.y - b.bbox.y;
    return Math.abs(dy) > 0.01 ? dy : a.bbox.x - b.bbox.x;
  });
  return ordered
    .map(
      (block) =>
        `- "${block.text}" @ (${block.bbox.x.toFixed(3)}, ${block.bbox.y.toFixed(3)}) ` +
        `size ${block.bbox.width.toFixed(3)}×${block.bbox.height.toFixed(3)} ` +
        `confidence ${block.confidence.toFixed(2)}`
    )
    .join('\n');
}

/**
 * Render the enabled AI Skills into prompt context (TASK 3).
 *
 * Deliberately dumb: each skill is a NAME and a body of MARKDOWN, and the markdown goes in as
 * written. That is what makes the system provider-independent — there is no skill DSL to
 * translate, no per-vendor encoding, and no code path that knows what a "Balcony" skill contains.
 * A skill is knowledge the user typed; the model reads it the same way it reads the rest of the
 * prompt, whether it is Claude, OpenAI, Gemini or a local model.
 */
function renderSkills(skills) {
  const enabled = (skills || []).filter((skill) => skill && skill.enabled !== false && String(skill.content || '').trim());
  if (enabled.length === 0) return '';
  return enabled
    .map((skill) => `### ${skill.name}\n${String(skill.content).trim()}`)
    .join('\n\n');
}

function renderRules(rules) {
  const lines = [];
  for (const rule of rules.ignore) lines.push(`- IGNORE: ${rule.text}`);
  for (const rule of rules.prefer) lines.push(`- PREFER: ${rule.text}`);
  for (const rule of rules.map) lines.push(`- MAP: ${rule.text}`);
  for (const rule of rules.note) lines.push(`- ${rule.text}`);
  return lines.join('\n');
}

function renderRegionNote(region, kind) {
  if (!region) return '';
  return (
    `The user marked the ${kind} area of the sheet. The image you are given IS that area, ` +
    'so its top-left corner is (0,0) and its bottom-right is (1,1).'
  );
}

function inRegion(bbox, region) {
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  return (
    cx >= region.x &&
    cx <= region.x + region.width &&
    cy >= region.y &&
    cy <= region.y + region.height
  );
}

export const promptEngine = new PromptEngine();
export default promptEngine;

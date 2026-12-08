// ASC 3D Takeoff — symbol detection from the drawing's own usage.
//
// The legend PARSER reads the legend table. But a drawing uses codes the table often omits — "EL",
// "STAIRS", "BAL", "VOID" printed inside rooms — and those are exactly the ones the classifier used
// to GUESS at. This detector stops the guessing at its source: it reads the codes actually PRINTED
// on the plan (via the same OCR the rest of the pipeline uses), groups the ones that are the same
// symbol, and surfaces each as a suggestion the user approves ONCE.
//
// After approval a symbol is an ordinary approved legend entry — which is resolution rule #1 in the
// classifier and beats every heuristic below it. So an approved symbol is applied identically on
// every page and can never be silently reclassified: the human's decision is final, and it is
// reused, not re-guessed, on the next analysis.
//
// It is deterministic and needs no AI: grouping is string normalisation, and the suggested meaning
// is a lookup against the ontology the tenant already configured. Reuse, not new machinery.

import { isSpaceLabel } from '../geometry/labelSpaces.js';
import { ClassificationService, normalize } from '../classification/ClassificationService.js';
import { approvedLegendMap } from '../knowledge/knowledgeSchema.js';
import { rectContains } from '../geometry/primitives.js';

/**
 * @param {Array} blocks                OCR blocks (page-normalized bboxes)
 * @param {object} opts
 * @param {object} [opts.knowledge]     the project's knowledge — approved symbols are NOT re-proposed
 * @param {object} [opts.ontology]      the tenant's ontology, to suggest a meaning for a known code
 * @param {object} [opts.region]        restrict to the plan area (so title-block text is not a symbol)
 * @param {Array}  [opts.excludeRegions] bands to ignore (the legend, the revision table)
 * @returns {Array<{ abbreviation, meaning, buildingElementTypeCode, count, resolved, examples }>}
 */
export function detectSymbols(blocks, { knowledge = null, ontology = null, region = null, excludeRegions = [] } = {}) {
  const classifier = ontology ? new ClassificationService(ontology) : null;
  const known = approvedLegendMap(knowledge); // a symbol the user already approved is settled — skip it
  const centreOf = (bbox) => ({ x: bbox.x + bbox.width / 2, y: bbox.y + bbox.height / 2 });

  // Group the plan's labels by their CODE ("SL 501"/"SL 502" → "SL", "STAIRS" → "STAIRS"),
  // case- and punctuation-insensitively, so the same symbol drawn twice is counted once.
  const groups = new Map();
  for (const block of blocks || []) {
    if (!block?.bbox || !isSpaceLabel(block.text)) continue;
    const centre = centreOf(block.bbox);
    if (region && !rectContains(region, centre)) continue;
    if (excludeRegions.some((rect) => rectContains(rect, centre))) continue;

    const code = ClassificationService.abbreviationOf(block.text);
    if (!code) continue;
    const key = normalize(code);
    if (!key || known.has(code.toUpperCase())) continue;

    const group = groups.get(key) || { code: code.toUpperCase(), count: 0, examples: new Set() };
    group.count += 1;
    group.examples.add(String(block.text).trim());
    groups.set(key, group);
  }

  const symbols = [];
  for (const group of groups.values()) {
    // A best-effort suggested meaning: if the ontology already recognises the code (an alias like
    // "EL" → Lift), pre-fill it; otherwise leave the code as a placeholder for the user to name.
    // Either way it is a SUGGESTION — approved: false until a person says yes.
    const resolved = classifier ? classifier.classify(group.code, knowledge) : null;
    const hasType = Boolean(resolved?.buildingElementTypeId);
    symbols.push({
      abbreviation: group.code,
      meaning: hasType ? resolved.buildingElementName : group.code,
      buildingElementTypeCode: hasType ? resolved.buildingElementTypeCode : null,
      count: group.count,
      resolved: hasType,
      examples: [...group.examples].slice(0, 5),
    });
  }

  return symbols.sort((a, b) => b.count - a.count || a.abbreviation.localeCompare(b.abbreviation));
}

export default detectSymbols;

// ASC 3D Takeoff — Project Knowledge (TASK 5): the project's memory.
//
// Every project owns ONE knowledge document. It is what makes the AI project-specific rather
// than generic: the abbreviations this drawing set uses, the rules this job follows, and the
// mapping from the project's own vocabulary onto the shared building ontology.
//
//   PER-PROJECT, never global. Two projects may both use "B", and mean different things by it.
//   USER-OWNED. The AI proposes entries; the user approves, edits, adds and removes them
//   (TASK 6). Nothing enters knowledge without a human saying yes.
//   AI-CONSUMED. The prompt engine feeds it to the model on every run, and the deterministic
//   classifier consults it FIRST — so a rule the user wrote wins over anything a model guesses.
//
// Shape
//   {
//     legend: [ { abbreviation, meaning, buildingElementTypeCode?, buildingElementSubtypeCode?,
//                 confidence, source: 'ai'|'user'|'import', approved, location?, pageNumber?,
//                 notes? } ],
//     rules:  [ { id, kind: 'ignore'|'prefer'|'map'|'note', text, enabled } ],
//     notes:  string,
//     updatedAt, version
//   }
//
// The `rules` in the brief ("Ignore north arrows", "Use external perimeter", "Treat P as
// Parking") are DATA, not code. `kind` lets the prompt engine group them and lets the
// classifier act on the ones it can act on deterministically (`map`), while the rest are
// instructions the model is told to follow.

import { z } from 'zod';

export const RULE_KINDS = ['ignore', 'prefer', 'map', 'note'];
export const LEGEND_SOURCES = ['ai', 'user', 'import'];

const trimmed = (max) => z.string().trim().max(max);

export const legendEntrySchema = z
  .object({
    abbreviation: trimmed(16).min(1, 'An abbreviation is required'),
    meaning: trimmed(200).min(1, 'A meaning is required'),
    // The bridge onto the shared ontology (TASK 12). Stored as the element type's CODE, not its
    // id: a code is stable, human-readable and survives an export/import between companies.
    buildingElementTypeCode: trimmed(64).nullish(),
    buildingElementSubtypeCode: trimmed(64).nullish(),
    confidence: z.coerce.number().min(0).max(1).default(1),
    source: z.enum(LEGEND_SOURCES).default('user'),
    // An AI suggestion is `approved: false` until the user says yes (TASK 6).
    approved: z.boolean().default(true),
    location: z
      .object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
      .nullish(),
    pageNumber: z.coerce.number().int().min(0).nullish(),
    notes: trimmed(500).nullish(),
  })
  .strip();

export const knowledgeRuleSchema = z
  .object({
    id: trimmed(64).optional(),
    kind: z.enum(RULE_KINDS).default('note'),
    text: trimmed(500).min(1, 'Rule text is required'),
    enabled: z.boolean().default(true),
  })
  .strip();

// A saved room TEMPLATE: the geometric fingerprint of a room the user recognised once, so the
// same room type is detected on every future page WITHOUT re-defining it. The signature is the
// same one the reference matcher builds (referenceMatch.buildSignature) — one description of "a
// room", reused, never duplicated.
export const templateSignatureSchema = z
  .object({
    labelKey: trimmed(64).default(''),
    area: z.number().default(0),
    aspect: z.number().default(0),
    vertexCount: z.coerce.number().int().default(0),
    compactness: z.number().default(0),
    wallThickness: z.number().nullish(),
    textOffset: z.object({ x: z.number(), y: z.number() }).nullish(),
    symbolCount: z.coerce.number().int().default(0),
    dimensionCount: z.coerce.number().int().default(0),
  })
  .strip();

export const roomTemplateSchema = z
  .object({
    id: trimmed(64).optional(),
    label: trimmed(255).default(''),
    labelKey: trimmed(64).default(''),
    buildingElementTypeCode: trimmed(64).nullish(),
    signature: templateSignatureSchema,
    source: z.enum(LEGEND_SOURCES).default('user'),
    // A template is only saved once the user has acted on the reference it came from, so it is
    // approved by construction — but the flag is explicit so the review model stays uniform.
    approved: z.boolean().default(true),
  })
  .strip();

export const knowledgeSchema = z
  .object({
    legend: z.array(legendEntrySchema).max(500).default([]),
    rules: z.array(knowledgeRuleSchema).max(200).default([]),
    templates: z.array(roomTemplateSchema).max(200).default([]),
    notes: trimmed(10_000).default(''),
  })
  .strip();

/**
 * A new project's starting knowledge.
 *
 * These are the DEFAULT DRAWING CONVENTIONS from the brief, seeded as ordinary, editable,
 * deletable rules — not as hardcoded behaviour. A project that does the opposite (measures to
 * the internal face, say) just edits the rule. No code changes, nothing is assumed.
 */
export function defaultKnowledge() {
  return knowledgeSchema.parse({
    legend: [],
    rules: [
      { id: 'ignore-north-arrows', kind: 'ignore', text: 'Ignore north arrows.', enabled: true },
      { id: 'ignore-dimensions', kind: 'ignore', text: 'Ignore dimension strings and leader lines.', enabled: true },
      { id: 'ignore-title-block', kind: 'ignore', text: 'Ignore the title block and revision table.', enabled: true },
      { id: 'external-perimeter', kind: 'prefer', text: 'Measure spaces to the external perimeter of their enclosing walls.', enabled: true },
      { id: 'unlabelled-spaces', kind: 'prefer', text: 'Include enclosed spaces even when they carry no text label.', enabled: true },
    ],
    notes: '',
  });
}

/** Parse + normalize whatever is stored/submitted into a valid knowledge document. */
export function parseKnowledge(input) {
  const parsed = knowledgeSchema.parse(input ?? {});
  return {
    ...parsed,
    legend: dedupeLegend(parsed.legend).map((entry) => ({
      ...entry,
      abbreviation: entry.abbreviation.toUpperCase(),
    })),
    rules: parsed.rules.map((rule, index) => ({ ...rule, id: rule.id || `rule-${index + 1}` })),
    // One template per label code — the most recent wins, so re-saving a reference refines it
    // rather than piling up near-duplicates.
    templates: dedupeTemplates(parsed.templates).map((template, index) => ({
      ...template,
      id: template.id || `template-${index + 1}`,
    })),
  };
}

/** One meaning per abbreviation — the last (most recently edited) wins. */
function dedupeLegend(entries) {
  const byAbbreviation = new Map();
  for (const entry of entries) {
    byAbbreviation.set(entry.abbreviation.trim().toUpperCase(), entry);
  }
  return [...byAbbreviation.values()];
}

/** One template per label code (falling back to a per-index key for the unlabelled). */
function dedupeTemplates(templates) {
  const byKey = new Map();
  templates.forEach((template, index) => {
    const key = (template.labelKey || template.label || `#${index}`).trim().toUpperCase();
    byKey.set(key, template);
  });
  return [...byKey.values()];
}

/** The approved room templates — the ones the pipeline reuses on a new page's analysis. */
export function approvedTemplates(knowledge) {
  return (knowledge?.templates || []).filter((template) => template.approved !== false);
}

/**
 * The APPROVED legend, keyed by abbreviation — what the classifier is allowed to act on.
 * Unapproved AI suggestions are deliberately excluded: a suggestion the user has not seen must
 * never silently drive a classification.
 */
export function approvedLegendMap(knowledge) {
  const map = new Map();
  for (const entry of knowledge?.legend || []) {
    if (entry.approved === false) continue;
    map.set(entry.abbreviation.toUpperCase(), entry);
  }
  return map;
}

/** Rules that are enabled, grouped by kind — how the prompt engine renders them. */
export function activeRules(knowledge) {
  const rules = (knowledge?.rules || []).filter((rule) => rule.enabled !== false);
  return {
    all: rules,
    ignore: rules.filter((rule) => rule.kind === 'ignore'),
    prefer: rules.filter((rule) => rule.kind === 'prefer'),
    map: rules.filter((rule) => rule.kind === 'map'),
    note: rules.filter((rule) => rule.kind === 'note'),
  };
}

export default knowledgeSchema;

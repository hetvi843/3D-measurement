// ASC 3D Takeoff — space → building-element classification (TASK 12).
//
// Maps a detected space's label onto the SHARED ontology that already exists — Building
// Category → Element Type → Subtype, managed in Settings → Asset Configuration and consumed by
// measurements, assets, assessments and exports. There is no second lookup table here, no
// hardcoded category list, and no enum: the vocabulary is whatever the tenant has configured,
// loaded from the same `/asset-lookups/building-*` data the rest of the app uses.
//
// It is DETERMINISTIC and runs the same way whether the LLM is mock or live. Classification is
// a lookup problem, not a language problem, so making it depend on a model would add cost,
// latency and non-determinism for nothing.
//
// Resolution order — strongest evidence first, and the project's own memory always wins:
//
//   1. Knowledge legend    "B" → Balcony, because THIS project's approved legend says so
//                          (TASK 5/6). A user-approved mapping beats every heuristic below.
//   2. Knowledge map rule  "Treat P as Parking" — a rule the user wrote, in words.
//   3. Exact code / name   the label IS an element's code or name ("Balcony", "parking").
//   4. Token match         the label CONTAINS an element's name ("UNIT 12 BALCONY").
//   5. Normalized match    punctuation/casing/plural-insensitive comparison.
//
// Anything that survives all five is left UNCLASSIFIED — deliberately. An unclassified space
// the user fixes in two clicks is a far better outcome than a confidently wrong one that ships
// into a reserve-fund report.

import { approvedLegendMap, activeRules } from '../knowledge/knowledgeSchema.js';

// How much certainty each route earns. These feed the proposal's overall confidence, so a
// space classified from a user-approved legend entry reads as more trustworthy than one
// matched by a fuzzy token — because it is.
const MATCH_CONFIDENCE = {
  'knowledge-legend': 1,
  'knowledge-rule': 0.95,
  'exact-code': 0.95,
  'exact-name': 0.95,
  // An alias is a name the TENANT configured for this element ("Elevator" for Lift). It is a
  // deliberate, curated equivalence, so it is trusted almost as much as the canonical name.
  'alias-match': 0.9,
  // A saved room template the user approved, matched by geometry on a later page. It is a curated
  // recognition, so it is trusted like an alias.
  template: 0.9,
  'token-match': 0.8,
  'normalized-match': 0.75,
  none: 0,
};

export class ClassificationService {
  /**
   * @param {object} ontology { categories, types, subtypes } — the tenant's configured ontology
   */
  constructor(ontology = { categories: [], types: [], subtypes: [] }) {
    this.ontology = ontology;
    this.byCode = new Map();
    this.byName = new Map();
    // Aliases are indexed separately from canonical names so a match can say WHICH it was — the
    // user sees "matched an alias you configured" rather than an unexplained classification.
    this.byAlias = new Map();

    for (const type of ontology.types || []) {
      if (type.code) this.byCode.set(normalize(type.code), type);
      if (type.name) this.byName.set(normalize(type.name), type);
      for (const alias of type.aliases || []) {
        const key = normalize(alias);
        // First definition wins, so a company's own type can't be shadowed by a global one that
        // happens to claim the same alias later in the list.
        if (key && !this.byAlias.has(key)) this.byAlias.set(key, type);
      }
    }
  }

  /**
   * Classify one label.
   *
   * @param {string} label       the text printed in the space, verbatim
   * @param {object} knowledge   the project's knowledge document
   * @returns {{
   *   buildingCategoryId, buildingCategoryName,
   *   buildingElementTypeId, buildingElementTypeCode, buildingElementName, color,
   *   buildingElementSubtypeId, buildingElementSubtypeName,
   *   matchedBy, matchConfidence, matchedOn
   * }}
   */
  classify(label, knowledge = null) {
    const text = String(label || '').trim();
    if (!text) return this.#unclassified('none');

    // 1 + 2 — the project's memory.
    const fromKnowledge = this.#fromKnowledge(text, knowledge);
    if (fromKnowledge) return fromKnowledge;

    // 3 — the label is exactly an element type.
    const key = normalize(text);
    const exactCode = this.byCode.get(key);
    if (exactCode) return this.#resolve(exactCode, 'exact-code', text);
    const exactName = this.byName.get(key);
    if (exactName) return this.#resolve(exactName, 'exact-name', text);

    // 4 — the label is a configured ALIAS of an element ("ELEVATOR" → Lift, "EL" → Lift).
    // This is what lets a drawing's vocabulary meet the platform's without a hardcoded synonym
    // list: the equivalence is data the tenant configured, not a rule in the code.
    const alias = this.byAlias.get(key);
    if (alias) return this.#resolve(alias, 'alias-match', key);

    // 5 — the label CONTAINS an element name or alias ("UNIT 12 BALCONY", "ELEVATOR LOBBY 2").
    const contained = this.#longestContainedType(text);
    if (contained) {
      return this.#resolve(contained.type, contained.viaAlias ? 'alias-match' : 'token-match', contained.matchedOn);
    }

    // 6 — punctuation/plural-insensitive.
    const stripped = normalize(text, { stripPlural: true });
    const loose = this.byName.get(stripped) || this.byAlias.get(stripped);
    if (loose) return this.#resolve(loose, 'normalized-match', text);

    return this.#unclassified('none');
  }

  /**
   * Resolve a building-element CODE straight to a full classification — used to apply a saved
   * room template's stored element to a geometrically-matching room. Returns unclassified when the
   * code is not in the tenant's ontology (a template whose element was later deleted).
   */
  classifyByElementCode(code) {
    const type = code ? this.byCode.get(normalize(code)) : null;
    return type ? this.#resolve(type, 'template', code) : this.#unclassified('none');
  }

  /**
   * The abbreviation a label is built on — "SL 104" → "SL", "B" → "B", "P-12" → "P".
   * This is what makes TASK 11 (learning) work: correcting one "B" teaches every other "B".
   */
  static abbreviationOf(label) {
    const text = String(label || '').trim().toUpperCase();
    if (!text) return null;
    // The leading run of letters, before any number, separator or space.
    const match = /^([A-Z][A-Z/&.]{0,7})(?:[\s\-_.#]|\d|$)/.exec(text);
    if (!match) return null;
    const token = match[1].replace(/[.\-_]$/, '');
    return token || null;
  }

  #fromKnowledge(text, knowledge) {
    if (!knowledge) return null;

    // A legend entry matches when the label IS the abbreviation, or is built on it ("SL 104").
    const legend = approvedLegendMap(knowledge);
    const abbreviation = ClassificationService.abbreviationOf(text);
    const entry = legend.get(String(text).trim().toUpperCase()) || (abbreviation ? legend.get(abbreviation) : null);

    if (entry) {
      // The legend may pin the element type explicitly (the user chose it in the Legend
      // Editor). If it doesn't, fall back to resolving the legend's MEANING against the
      // ontology — "B = Balcony" classifies as Balcony even if nobody linked it by hand, and
      // "EL = Elevator" reaches the "Lift" element through its configured alias, because a
      // drawing is entitled to call it whatever the practice calls it.
      const meaningKey = normalize(entry.meaning);
      const type =
        (entry.buildingElementTypeCode && this.byCode.get(normalize(entry.buildingElementTypeCode))) ||
        this.byName.get(meaningKey) ||
        this.byAlias.get(meaningKey) ||
        this.#longestContainedType(entry.meaning)?.type ||
        null;

      if (type) {
        const resolved = this.#resolve(type, 'knowledge-legend', entry.abbreviation);
        // An explicit subtype on the legend entry overrides the type's default.
        if (entry.buildingElementSubtypeCode) {
          const subtype = (this.ontology.subtypes || []).find(
            (s) =>
              s.buildingElementTypeId === type.id &&
              normalize(s.code) === normalize(entry.buildingElementSubtypeCode)
          );
          if (subtype) {
            resolved.buildingElementSubtypeId = subtype.id;
            resolved.buildingElementSubtypeName = subtype.name;
          }
        }
        return resolved;
      }
    }

    // A `map` rule the user wrote in words: "Treat P as Parking", "P → Parking", "P = Parking".
    for (const rule of activeRules(knowledge).map) {
      const mapping = parseMapRule(rule.text);
      if (!mapping) continue;
      const matchesLabel =
        normalize(mapping.from) === normalize(text) ||
        (abbreviation && normalize(mapping.from) === normalize(abbreviation));
      if (!matchesLabel) continue;

      const target = normalize(mapping.to);
      const type =
        this.byName.get(target) ||
        this.byCode.get(target) ||
        this.byAlias.get(target) ||
        this.#longestContainedType(mapping.to)?.type;
      if (type) return this.#resolve(type, 'knowledge-rule', rule.text);
    }

    return null;
  }

  // The LONGEST element name (or alias) contained in the label wins, so "Lift Lobby" beats "Lift"
  // for a space labelled "LIFT LOBBY", and "Elevator Lobby" beats "Elevator" — a shorter
  // accidental substring must never outrank a fuller, more specific match.
  #longestContainedType(text) {
    const haystack = ` ${normalize(text)} `;
    let best = null;

    const consider = (name, type, viaAlias) => {
      if (name.length < 3) return; // a 1–2 letter token would match almost anything
      if (!haystack.includes(` ${name} `) && !haystack.includes(name)) return;
      if (!best || name.length > best.matchedOn.length) best = { type, matchedOn: name, viaAlias };
    };

    for (const [name, type] of this.byName) consider(name, type, false);
    for (const [alias, type] of this.byAlias) consider(alias, type, true);

    return best;
  }

  #resolve(type, matchedBy, matchedOn) {
    const category = (this.ontology.categories || []).find((c) => c.id === type.buildingCategoryId) || null;
    return {
      buildingCategoryId: category?.id ?? null,
      buildingCategoryName: category?.name ?? type.parentClassification ?? null,
      buildingElementTypeId: type.id,
      buildingElementTypeCode: type.code,
      buildingElementName: type.name,
      buildingElementClassification: type.parentClassification ?? category?.name ?? null,
      color: type.color || null,
      buildingElementSubtypeId: null,
      buildingElementSubtypeName: null,
      matchedBy,
      matchedOn,
      matchConfidence: MATCH_CONFIDENCE[matchedBy] ?? 0,
    };
  }

  // eslint-disable-next-line class-methods-use-this
  #unclassified(matchedBy) {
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
      matchedBy,
      matchedOn: null,
      matchConfidence: MATCH_CONFIDENCE[matchedBy] ?? 0,
    };
  }
}

/** "Treat P as Parking" / "P → Parking" / "Map P to Parking" → { from: 'P', to: 'Parking' }. */
export function parseMapRule(text) {
  const value = String(text || '').trim();

  const patterns = [
    /^treat\s+"?([^"]+?)"?\s+as\s+"?([^".]+?)"?\.?$/i,
    /^map\s+"?([^"]+?)"?\s+to\s+"?([^".]+?)"?\.?$/i,
    /^"?([^"=→>]+?)"?\s*(?:=|→|->|=>)\s*"?([^".]+?)"?\.?$/,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (match) return { from: match[1].trim(), to: match[2].trim() };
  }
  return null;
}

/** Casing/punctuation/whitespace-insensitive key. Optionally collapses a trailing plural. */
export function normalize(text, { stripPlural = false } = {}) {
  let value = String(text || '')
    .toLowerCase()
    .replace(/[_\-/]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripPlural) value = value.replace(/(\w{3,})s$/, '$1');
  return value;
}

export { MATCH_CONFIDENCE };
export default ClassificationService;

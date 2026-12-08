// ASC 3D Takeoff — Knowledge, legend parsing, classification, learning, confidence (TASK 17).
//
// The deterministic core of the AI subsystem: the parts that decide what a drawing MEANS. They
// run identically whether the LLM is mock or live, which is why they are worth testing hardest.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseKnowledge,
  defaultKnowledge,
  approvedLegendMap,
  activeRules,
} from '../src/ai/knowledge/knowledgeSchema.js';
import {
  renderKnowledgeMarkdown,
  parseKnowledgeMarkdown,
} from '../src/ai/knowledge/knowledgeMarkdown.js';
import { parseLegendRows, parseInlineRow } from '../src/ai/legend/legendParser.js';
import { ClassificationService, parseMapRule, normalize } from '../src/ai/classification/ClassificationService.js';
import { LearningService } from '../src/ai/learning/LearningService.js';
import { bandOf, describeConfidence, combineConfidence } from '../src/ai/confidence.js';
import { normalizeOcrResult } from '../src/ai/ocr/OcrProvider.js';
import { mergeAdjacent } from '../src/ai/ocr/PdfTextLayerProvider.js';
import { promptEngine } from '../src/ai/prompts/PromptEngine.js';
import { isSpaceLabel } from '../src/ai/geometry/labelSpaces.js';

const ONTOLOGY = {
  categories: [{ id: 'cat-space', name: 'Space', code: 'space' }],
  types: [
    { id: 't-balcony', name: 'Balcony', code: 'balcony', color: '#0ea5e9', buildingCategoryId: 'cat-space', parentClassification: 'Space' },
    { id: 't-parking', name: 'Parking', code: 'parking', color: '#64748b', buildingCategoryId: 'cat-space' },
    { id: 't-apartment', name: 'Apartment', code: 'apartment', color: '#6366f1', buildingCategoryId: 'cat-space' },
    { id: 't-lift', name: 'Lift', code: 'lift', color: '#8b5cf6', buildingCategoryId: 'cat-space' },
    { id: 't-lift-lobby', name: 'Lift Lobby', code: 'lift-lobby', color: '#a78bfa', buildingCategoryId: 'cat-space' },
  ],
  subtypes: [{ id: 's-exterior', buildingElementTypeId: 't-balcony', name: 'Exterior', code: 'exterior' }],
};

const block = (id, text, x, y, w = 0.05, h = 0.02, confidence = 0.95) => ({
  id,
  text,
  confidence,
  bbox: { x, y, width: w, height: h },
  pageNumber: 1,
});

// ===========================================================================
// Legend parsing (TASK 4)
// ===========================================================================

test('parses the inline legend forms a drawing actually uses', () => {
  assert.deepEqual(parseInlineRow('SL = Strata Lot'), { abbreviation: 'SL', meaning: 'Strata Lot' });
  assert.deepEqual(parseInlineRow('B — Balcony'), { abbreviation: 'B', meaning: 'Balcony' });
  assert.deepEqual(parseInlineRow('AM : Amenity'), { abbreviation: 'AM', meaning: 'Amenity' });
  assert.deepEqual(parseInlineRow('ELEC - Electrical'), { abbreviation: 'ELEC', meaning: 'Electrical' });
  assert.deepEqual(parseInlineRow('P    PARKING'), { abbreviation: 'P', meaning: 'PARKING' });
});

test('a meaning printed in capitals is still a meaning, not a second key', () => {
  // The failure this guards against: rejecting "P → PARKING" because "PARKING" is uppercase.
  // Length is the signal, not case — legends routinely set the meaning in capitals.
  const row = parseInlineRow('B = BALCONY');
  assert.deepEqual(row, { abbreviation: 'B', meaning: 'BALCONY' });
});

test('does not mistake ordinary prose for a legend row', () => {
  assert.equal(parseInlineRow('AREA SCHEDULE'), null);
  assert.equal(parseInlineRow('Drawn by: J. Smith'), null, 'a title-block field is not a legend row');
  assert.equal(parseInlineRow('SL = B'), null, 'a key mapped to another key is not a meaning');
});

test('reads a TWO-COLUMN legend table — the layout a regex over joined text would miss', () => {
  const blocks = [
    block('a1', 'SL', 0.70, 0.10, 0.02), block('a2', 'Strata Lot', 0.76, 0.10, 0.07),
    block('b1', 'B', 0.70, 0.14, 0.02), block('b2', 'Balcony', 0.76, 0.14, 0.06),
    block('c1', 'ELEC', 0.70, 0.18, 0.04), block('c2', 'Electrical', 0.76, 0.18, 0.07),
  ];

  const entries = parseLegendRows(blocks);
  const map = Object.fromEntries(entries.map((e) => [e.abbreviation, e.meaning]));

  assert.equal(map.SL, 'Strata Lot');
  assert.equal(map.B, 'Balcony');
  assert.equal(map.ELEC, 'Electrical');
  assert.ok(entries.every((e) => e.layout === 'two-column'));
});

test('restricts parsing to the marked legend region when there is one', () => {
  const blocks = [
    block('in1', 'B', 0.70, 0.10, 0.02), block('in2', 'Balcony', 0.76, 0.10, 0.06),
    // A lookalike pair out on the plan — must not be read as a legend row.
    block('out1', 'X', 0.10, 0.50, 0.02), block('out2', 'Something', 0.16, 0.50, 0.06),
  ];

  const region = { x: 0.66, y: 0.05, width: 0.3, height: 0.2 };
  const entries = parseLegendRows(blocks, { region });

  assert.equal(entries.length, 1);
  assert.equal(entries[0].abbreviation, 'B');
});

test('low OCR confidence flows through to a low legend confidence — never silently dropped', () => {
  const blocks = [block('x', 'SL = Strata Lot', 0.7, 0.1, 0.2, 0.02, 0.4)];
  const [entry] = parseLegendRows(blocks);

  assert.equal(entry.abbreviation, 'SL');
  assert.ok(entry.confidence < 0.5, 'the uncertainty is preserved, not laundered away');
  assert.equal(bandOf(entry.confidence), 'low');
});

test('the same abbreviation seen twice keeps the strongest reading', () => {
  const blocks = [
    block('weak', 'B = Balcony', 0.7, 0.1, 0.2, 0.02, 0.4),
    block('strong', 'B = Balcony', 0.7, 0.3, 0.2, 0.02, 1.0),
  ];
  const entries = parseLegendRows(blocks);
  assert.equal(entries.length, 1);
  assert.ok(entries[0].confidence > 0.8);
});

// ===========================================================================
// Project Knowledge (TASK 5)
// ===========================================================================

test('a new project starts with the standard drawing conventions as EDITABLE rules', () => {
  const knowledge = defaultKnowledge();
  const rules = activeRules(knowledge);

  assert.ok(rules.ignore.some((r) => /north arrow/i.test(r.text)));
  assert.ok(rules.prefer.some((r) => /external perimeter/i.test(r.text)));
  // They are data, not code: every one can be turned off or deleted.
  assert.ok(knowledge.rules.every((r) => typeof r.id === 'string' && r.enabled === true));
});

test('the classifier only ever sees APPROVED legend entries', () => {
  const knowledge = parseKnowledge({
    legend: [
      { abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' },
      { abbreviation: 'P', meaning: 'Parking', approved: false, source: 'ai' },
    ],
  });

  const approved = approvedLegendMap(knowledge);
  assert.ok(approved.has('B'));
  assert.ok(!approved.has('P'), 'an unreviewed AI suggestion must not drive a classification');
});

test('Knowledge.md ⇄ Knowledge.json round-trips losslessly', () => {
  const original = parseKnowledge({
    legend: [
      { abbreviation: 'SL', meaning: 'Strata Lot', buildingElementTypeCode: 'apartment', approved: true, source: 'user', confidence: 1 },
      { abbreviation: 'B', meaning: 'Balcony', approved: false, source: 'ai', confidence: 0.7 },
    ],
    rules: [
      { id: 'rule-1', kind: 'ignore', text: 'Ignore north arrows.', enabled: true },
      { id: 'rule-2', kind: 'prefer', text: 'Use the external perimeter.', enabled: true },
      { id: 'rule-3', kind: 'map', text: 'Treat P as Parking', enabled: false },
    ],
    notes: 'Level 3 was re-drawn in 2019.',
  });

  const markdown = renderKnowledgeMarkdown(original);
  const reparsed = parseKnowledgeMarkdown(markdown);

  assert.equal(reparsed.legend.length, 2);
  assert.equal(reparsed.legend.find((e) => e.abbreviation === 'SL').meaning, 'Strata Lot');
  assert.equal(reparsed.legend.find((e) => e.abbreviation === 'SL').buildingElementTypeCode, 'apartment');
  assert.equal(reparsed.legend.find((e) => e.abbreviation === 'B').approved, false, 'pending stays pending');

  assert.equal(reparsed.rules.length, 3);
  assert.equal(reparsed.rules.find((r) => r.kind === 'map').enabled, false, 'a disabled rule stays disabled');
  assert.equal(reparsed.notes, 'Level 3 was re-drawn in 2019.');

  // And rendering the reparsed document reproduces the same Markdown.
  assert.equal(renderKnowledgeMarkdown(reparsed), markdown);
});

test('a hand-written Knowledge.md is understood, not just one we generated', () => {
  const handWritten = `# Project Knowledge

## Legend
- SL = Strata Lot
- B: Balcony

## Rules
- [ignore] Ignore the north arrow
- Measure to the outside face

## Notes
Ask the strata manager about the roof deck.
`;

  const parsed = parseKnowledgeMarkdown(handWritten);

  assert.equal(parsed.legend.length, 2);
  assert.equal(parsed.legend.find((e) => e.abbreviation === 'SL').meaning, 'Strata Lot');
  assert.equal(parsed.rules.length, 2);
  assert.equal(parsed.rules[0].kind, 'ignore');
  assert.equal(parsed.rules[1].kind, 'note', 'an untagged rule is a note — the safe default');
  assert.match(parsed.notes, /strata manager/);
});

// ===========================================================================
// Classification onto the SHARED ontology (TASK 12)
// ===========================================================================

test('the project’s legend outranks everything — it is the project’s own decision', () => {
  const classifier = new ClassificationService(ONTOLOGY);
  const knowledge = parseKnowledge({
    legend: [{ abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' }],
  });

  const result = classifier.classify('B', knowledge);
  assert.equal(result.buildingElementTypeId, 't-balcony');
  assert.equal(result.buildingCategoryId, 'cat-space');
  assert.equal(result.color, '#0ea5e9');
  assert.equal(result.matchedBy, 'knowledge-legend');
  assert.equal(result.matchConfidence, 1);
});

test('a label built on an abbreviation is classified by it ("SL 104" → SL)', () => {
  const classifier = new ClassificationService(ONTOLOGY);
  const knowledge = parseKnowledge({
    legend: [{ abbreviation: 'SL', meaning: 'Strata Lot', buildingElementTypeCode: 'apartment', approved: true, source: 'user' }],
  });

  for (const label of ['SL 104', 'SL-12', 'SL_3', 'SL104']) {
    assert.equal(classifier.classify(label, knowledge).buildingElementTypeId, 't-apartment', label);
  }
});

test('a legend entry can pin a SUBTYPE as well as a type', () => {
  const classifier = new ClassificationService(ONTOLOGY);
  const knowledge = parseKnowledge({
    legend: [{
      abbreviation: 'B', meaning: 'Balcony',
      buildingElementTypeCode: 'balcony', buildingElementSubtypeCode: 'exterior',
      approved: true, source: 'user',
    }],
  });

  const result = classifier.classify('B', knowledge);
  assert.equal(result.buildingElementSubtypeId, 's-exterior');
  assert.equal(result.buildingElementSubtypeName, 'Exterior');
});

test('a plain-English map rule classifies ("Treat P as Parking")', () => {
  const classifier = new ClassificationService(ONTOLOGY);
  const knowledge = parseKnowledge({ rules: [{ kind: 'map', text: 'Treat P as Parking', enabled: true }] });

  const result = classifier.classify('P', knowledge);
  assert.equal(result.buildingElementTypeId, 't-parking');
  assert.equal(result.matchedBy, 'knowledge-rule');
});

test('parseMapRule understands the ways a person writes a mapping', () => {
  assert.deepEqual(parseMapRule('Treat P as Parking'), { from: 'P', to: 'Parking' });
  assert.deepEqual(parseMapRule('Map SL to Strata Lot'), { from: 'SL', to: 'Strata Lot' });
  assert.deepEqual(parseMapRule('B → Balcony'), { from: 'B', to: 'Balcony' });
  assert.deepEqual(parseMapRule('AM = Amenity'), { from: 'AM', to: 'Amenity' });
  assert.equal(parseMapRule('Ignore north arrows'), null);
});

test('falls back to the ontology’s own names when there is no knowledge', () => {
  const classifier = new ClassificationService(ONTOLOGY);
  assert.equal(classifier.classify('Balcony').buildingElementTypeId, 't-balcony');
  assert.equal(classifier.classify('parking').buildingElementTypeId, 't-parking');
  assert.equal(classifier.classify('UNIT 12 BALCONY').buildingElementTypeId, 't-balcony');
});

test('the LONGEST matching element name wins — "LIFT LOBBY" is not a "LIFT"', () => {
  const classifier = new ClassificationService(ONTOLOGY);
  const result = classifier.classify('LIFT LOBBY', null);
  assert.equal(result.buildingElementTypeId, 't-lift-lobby');
});

test('an unknown label is left UNCLASSIFIED rather than guessed', () => {
  const classifier = new ClassificationService(ONTOLOGY);
  const result = classifier.classify('ZZ9', null);

  assert.equal(result.buildingElementTypeId, null);
  assert.equal(result.matchedBy, 'none');
  // A wrong classification propagates into measurements, assets and reserve-fund reports.
  // Being unsure is recoverable in two clicks; being confidently wrong is not.
});

test('abbreviationOf extracts the code a label is built on', () => {
  assert.equal(ClassificationService.abbreviationOf('SL 104'), 'SL');
  assert.equal(ClassificationService.abbreviationOf('B'), 'B');
  assert.equal(ClassificationService.abbreviationOf('P-12'), 'P');
  assert.equal(ClassificationService.abbreviationOf('ELEC 2'), 'ELEC');
  assert.equal(ClassificationService.abbreviationOf('104'), null, 'a number is not a code');
});

test('normalize is punctuation, case and separator insensitive', () => {
  assert.equal(normalize('Lift-Lobby'), 'lift lobby');
  assert.equal(normalize('LIFT_LOBBY'), 'lift lobby');
  assert.equal(normalize('Rooms', { stripPlural: true }), 'room');
});

// ===========================================================================
// Learning (TASK 11)
// ===========================================================================

test('correcting one balcony teaches the project and suggests the other Bs', () => {
  const learning = new LearningService();
  const proposals = [
    { id: 'p1', label: 'B', status: 'PENDING', buildingElementTypeId: null },
    { id: 'p2', label: 'B 2', status: 'PENDING', buildingElementTypeId: null },
    { id: 'p3', label: 'B-3', status: 'PENDING', buildingElementTypeId: null },
    { id: 'p4', label: 'LOBBY', status: 'PENDING', buildingElementTypeId: null },
  ];

  const result = learning.apply({
    knowledge: defaultKnowledge(),
    correction: { proposalId: 'p1', label: 'B', buildingElementTypeId: 't-balcony' },
    proposals,
    ontology: ONTOLOGY,
  });

  // It wrote an INSPECTABLE legend row — not a hidden weight.
  assert.equal(result.learned.abbreviation, 'B');
  assert.equal(result.learned.meaning, 'Balcony');
  assert.equal(result.learned.buildingElementTypeCode, 'balcony');
  assert.equal(result.learned.source, 'user');
  assert.equal(result.learned.approved, true);

  // And it suggests the OTHER Bs — it does not silently change them.
  const suggested = result.similar.map((s) => s.proposalId).sort();
  assert.deepEqual(suggested, ['p2', 'p3']);
  assert.ok(result.similar.every((s) => s.to.buildingElementTypeId === 't-balcony'));
  assert.ok(!suggested.includes('p4'), 'an unrelated space is not swept up');
  assert.ok(!suggested.includes('p1'), 'the corrected one is not re-suggested to itself');
});

test('the learning PERSISTS — the next drawing in the project starts already knowing', () => {
  const learning = new LearningService();
  const { knowledge } = learning.apply({
    knowledge: defaultKnowledge(),
    correction: { label: 'B', buildingElementTypeId: 't-balcony' },
    proposals: [],
    ontology: ONTOLOGY,
  });

  // A fresh page, classified against the updated knowledge — no re-teaching needed.
  const classifier = new ClassificationService(ONTOLOGY);
  assert.equal(classifier.classify('B 7', knowledge).buildingElementTypeId, 't-balcony');
});

test('a correction that teaches nothing generalisable stays local', () => {
  const learning = new LearningService();
  const result = learning.apply({
    knowledge: defaultKnowledge(),
    // Renaming ONE space to a proper noun says nothing about any other space.
    correction: { label: '104', buildingElementTypeId: 't-apartment' },
    proposals: [{ id: 'p2', label: '105', status: 'PENDING' }],
    ontology: ONTOLOGY,
  });

  assert.equal(result.learned, null);
  assert.deepEqual(result.similar, []);
});

test('a proposal the user already reviewed is never swept up by a later correction', () => {
  const learning = new LearningService();
  const result = learning.apply({
    knowledge: defaultKnowledge(),
    correction: { proposalId: 'p1', label: 'B', buildingElementTypeId: 't-balcony' },
    proposals: [
      { id: 'p2', label: 'B 2', status: 'REJECTED', buildingElementTypeId: null },
      { id: 'p3', label: 'B 3', status: 'APPROVED', buildingElementTypeId: 't-parking' },
      { id: 'p4', label: 'B 4', status: 'PENDING', buildingElementTypeId: null },
    ],
    ontology: ONTOLOGY,
  });

  assert.deepEqual(result.similar.map((s) => s.proposalId), ['p4']);
});

// ===========================================================================
// Confidence (TASK 14)
// ===========================================================================

test('confidence bands are green / yellow / red at the configured thresholds', () => {
  assert.equal(bandOf(0.95), 'high');
  assert.equal(bandOf(0.85), 'high');
  assert.equal(bandOf(0.7), 'medium');
  assert.equal(bandOf(0.6), 'medium');
  assert.equal(bandOf(0.59), 'low');
  assert.equal(bandOf(0), 'low');
});

test('EVERY band still requires approval — high confidence is not consent', () => {
  for (const value of [0.99, 0.7, 0.1]) {
    assert.equal(describeConfidence(value).requiresApproval, true);
  }
});

test('a low-confidence proposal is excluded from a bulk approve', () => {
  assert.equal(describeConfidence(0.95).bulkApprovable, true);
  assert.equal(describeConfidence(0.65).bulkApprovable, true);
  assert.equal(describeConfidence(0.3).bulkApprovable, false);
});

test('the band colour does not collide with the building element’s colour', () => {
  const described = describeConfidence(0.9);
  assert.equal(described.bandColor, '#16a34a');
  assert.equal(described.color, undefined, 'a proposal’s `color` is its ELEMENT colour, not its band');
});

test('combining uncertainties is honest — three "probably"s are not a "definitely"', () => {
  const combined = combineConfidence({
    geometry: { value: 0.8, weight: 2 },
    classification: { value: 0.5, weight: 1 },
  });
  assert.ok(combined < 0.8 && combined > 0.5, `expected a value between the two, got ${combined}`);
});

// ===========================================================================
// OCR contract (TASK 3)
// ===========================================================================

test('every OCR engine is normalized to the same contract: text, box, coordinates, confidence', () => {
  const result = normalizeOcrResult({
    engine: 'tesseract',
    page: 2,
    width: 1000,
    height: 500,
    blocks: [
      { text: '  KITCHEN  ', confidence: 87, pixelBbox: { x: 100, y: 50, width: 200, height: 25 } },
      { text: '', confidence: 90, pixelBbox: { x: 0, y: 0, width: 10, height: 10 } }, // empty → dropped
    ],
  });

  assert.equal(result.blocks.length, 1);
  const [only] = result.blocks;
  assert.equal(only.text, 'KITCHEN', 'whitespace is collapsed');
  assert.equal(only.confidence, 0.87, 'a 0..100 engine is rescaled to 0..1');
  assert.deepEqual(only.bbox, { x: 0.1, y: 0.1, width: 0.2, height: 0.05 }, 'boxes are normalized to the page');
  assert.deepEqual(only.pixelBbox, { x: 100, y: 50, width: 200, height: 25 }, 'the pixel box is kept too');
  assert.equal(only.pageNumber, 2);
});

test('the PDF text layer merges glyph runs back into the row a human reads', () => {
  const merged = mergeAdjacent([
    { id: '1', text: 'Strata', confidence: 1, pixelBbox: { x: 100, y: 50, width: 40, height: 12 } },
    { id: '2', text: 'Lot', confidence: 1, pixelBbox: { x: 143, y: 50, width: 20, height: 12 } },
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].text, 'Strata Lot');
});

test('a legend table’s column gap is NOT merged — the two cells stay two cells', () => {
  // The failure this guards against: gluing the key column onto the meaning column would destroy
  // the layout signal, and the two-column parser (the one that reads real legends) would never
  // see a row at all.
  const merged = mergeAdjacent([
    { id: '1', text: 'P', confidence: 1, pixelBbox: { x: 100, y: 50, width: 8, height: 12 } },
    { id: '2', text: 'PARKING', confidence: 1, pixelBbox: { x: 160, y: 50, width: 60, height: 12 } },
  ]);

  assert.equal(merged.length, 2, 'a column gap separates cells');

  // …and the two-column parser then reads them as the row a human sees. The row is inside a
  // legend region the user marked, which is what makes a SINGLE row admissible: on an unmarked
  // sheet one isolated pair is not evidence of a legend (see the orphan-entry test below).
  const [entry] = parseLegendRows(
    merged.map((m, i) => ({
      id: String(i),
      text: m.text,
      confidence: 1,
      bbox: { x: m.pixelBbox.x / 1000, y: m.pixelBbox.y / 500, width: m.pixelBbox.width / 1000, height: m.pixelBbox.height / 500 },
    })),
    { region: { x: 0.05, y: 0.05, width: 0.4, height: 0.2 } }
  );
  assert.equal(entry.abbreviation, 'P');
  assert.equal(entry.meaning, 'PARKING');
});

// --- ORPHAN LEGEND ENTRIES (the bug the client reported) ---------------------
//
// "Investigate why orphan legend entries exist." They existed because the two-column pass ran
// over EVERY text block on the sheet when no legend region was marked. A drawing's title block,
// revision table and general notes are full of short capitalised tokens sitting to the left of a
// phrase — and every one of them became a "legend entry" the user then had to delete by hand.
//
// A legend is a TABLE. These tests hold the parser to that.

test('orphan: an isolated key + phrase on an unmarked sheet is NOT a legend entry', () => {
  const blocks = [
    // A title-block field. Structurally identical to a legend row; semantically nothing like one.
    block('t1', 'A', 0.62, 0.92, 0.01),
    block('t2', 'Issued for construction', 0.66, 0.92, 0.2),
    // A note, elsewhere entirely.
    block('n1', 'N', 0.05, 0.40, 0.01),
    block('n2', 'Refer to structural drawings', 0.09, 0.40, 0.25),
  ];

  assert.deepEqual(parseLegendRows(blocks), [], 'two coincidences are not a legend');
});

test('a real legend — an aligned column of rows — IS still detected without any region', () => {
  const blocks = [
    block('a1', 'SL', 0.70, 0.10, 0.02), block('a2', 'Strata Lot', 0.76, 0.10, 0.08),
    block('b1', 'B', 0.70, 0.14, 0.02), block('b2', 'Balcony', 0.76, 0.14, 0.08),
    block('c1', 'P', 0.70, 0.18, 0.02), block('c2', 'Parking', 0.76, 0.18, 0.08),
    // …and a title-block field far away, which must still be ignored.
    block('x1', 'A', 0.10, 0.92, 0.01), block('x2', 'Issued for tender', 0.14, 0.92, 0.2),
  ];

  const entries = parseLegendRows(blocks);
  const map = Object.fromEntries(entries.map((e) => [e.abbreviation, e.meaning]));

  assert.deepEqual(Object.keys(map).sort(), ['B', 'P', 'SL'], 'the table, and only the table');
  assert.equal(map.SL, 'Strata Lot');
});

test('orphan: an entry whose meaning is empty or a dimension is never suggested', () => {
  const blocks = [
    block('a1', 'SL', 0.70, 0.10, 0.02), block('a2', 'Strata Lot', 0.76, 0.10, 0.08),
    block('b1', 'B', 0.70, 0.14, 0.02), block('b2', 'Balcony', 0.76, 0.14, 0.08),
    block('c1', 'W', 0.70, 0.18, 0.02), block('c2', '1200mm', 0.76, 0.18, 0.08),
    block('d1', 'H', 0.70, 0.22, 0.02), block('d2', '1:100', 0.76, 0.22, 0.08),
  ];

  const found = parseLegendRows(blocks).map((e) => e.abbreviation);

  assert.deepEqual(found.sort(), ['B', 'SL'], 'a dimension and a scale are not meanings');
});

test('a dimension, a scale note and a north arrow are not space labels', () => {
  assert.equal(isSpaceLabel('KITCHEN'), true);
  assert.equal(isSpaceLabel('SL 104'), true);
  assert.equal(isSpaceLabel('3600mm'), false);
  assert.equal(isSpaceLabel('12.5 m²'), false);
  assert.equal(isSpaceLabel('1:100'), false);
  assert.equal(isSpaceLabel('N'), false);
  assert.equal(isSpaceLabel('FFL 24.500'), false);
  assert.equal(isSpaceLabel('2400'), false);
});

// ===========================================================================
// Prompt engine (TASK 7)
// ===========================================================================

test('the prompt is built from OCR + Knowledge + the ontology — and no prompt lives in React', () => {
  const request = promptEngine.buildSpacesRequest({
    ocr: { blocks: [block('b1', 'BALCONY', 0.2, 0.3)] },
    knowledge: parseKnowledge({
      legend: [{ abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' }],
      rules: [{ kind: 'ignore', text: 'Ignore north arrows.', enabled: true }],
    }),
    elementTypes: [{ code: 'balcony', name: 'Balcony', categoryName: 'Space' }],
    faces: [{ id: 'r0', points: [{ x: 0, y: 0 }], centroid: { x: 0.2, y: 0.3 }, area: 0.1, holes: [] }],
    image: { mime: 'image/png', base64: 'AAA' },
  });

  assert.equal(request.task, 'spaces');
  assert.ok(request.json);
  assert.ok(request.schema.properties.spaces);
  assert.equal(request.images.length, 1);

  // The four inputs the brief names are all present in the rendered prompt.
  assert.match(request.prompt, /BALCONY/, 'the OCR text');
  assert.match(request.prompt, /B = Balcony/, 'the project’s legend');
  assert.match(request.prompt, /balcony: Balcony/, 'the configured ontology — the ONLY vocabulary');
  assert.match(request.prompt, /IGNORE: Ignore north arrows/, 'the project’s rules');
  assert.match(request.prompt, /traced from the drawing’s wall lines/, 'the geometry already extracted');

  // And the structured evidence rides alongside, for the mock to reason over.
  assert.equal(request.context.ocrBlocks.length, 1);
  assert.equal(request.context.faces.length, 1);
});

test('the legend prompt tells the model not to repeat what the project already knows', () => {
  const request = promptEngine.buildLegendRequest({
    ocr: { blocks: [block('b1', 'SL = Strata Lot', 0.7, 0.1)] },
    knowledge: parseKnowledge({
      legend: [{ abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' }],
    }),
  });

  assert.equal(request.task, 'legend');
  assert.match(request.prompt, /Already known for this project/);
  assert.match(request.prompt, /B = Balcony/);
});

// ASC 3D Takeoff — symbol detection + reuse (the "symbols are guessed" fix).
//
// Detect the codes the drawing actually PRINTS, group the ones that are the same symbol, and
// surface each for approval. After approval a symbol is an approved legend entry — resolution
// rule #1 in the classifier — so EL / STAIRS / BAL / VOID classify identically on every page and
// are never silently reclassified. Deterministic: no AI is used.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSymbols } from '../src/ai/legend/symbolDetector.js';
import { ClassificationService } from '../src/ai/classification/ClassificationService.js';
import { parseKnowledge } from '../src/ai/knowledge/knowledgeSchema.js';

const ONTOLOGY = {
  categories: [{ id: 'cat-space', name: 'Space', code: 'space' }],
  types: [
    { id: 't-lift', name: 'Lift', code: 'lift', color: '#8b5cf6', buildingCategoryId: 'cat-space', aliases: ['el', 'elevator', 'lift'] },
    { id: 't-stair', name: 'Staircase', code: 'staircase', color: '#eab308', buildingCategoryId: 'cat-space', aliases: ['st', 'stair', 'stairs'] },
    { id: 't-balcony', name: 'Balcony', code: 'balcony', color: '#0ea5e9', buildingCategoryId: 'cat-space', aliases: ['b', 'balcony'] },
  ],
  subtypes: [],
};

const block = (text, x, y) => ({
  id: `${text}-${x}-${y}`,
  text,
  confidence: 0.95,
  bbox: { x, y, width: 0.04, height: 0.02 },
  pageNumber: 1,
});

// The four codes from the brief, printed around a plan (some more than once).
const PLAN = [
  block('EL', 0.30, 0.30), block('EL', 0.60, 0.30),
  block('STAIRS', 0.40, 0.50),
  block('BAL', 0.10, 0.20), block('BAL', 0.80, 0.20),
  block('VOID', 0.50, 0.60),
];

test('detects the printed codes, grouped and counted', () => {
  const symbols = detectSymbols(PLAN, { ontology: ONTOLOGY });
  const byCode = Object.fromEntries(symbols.map((s) => [s.abbreviation, s]));

  assert.deepEqual(Object.keys(byCode).sort(), ['BAL', 'EL', 'STAIRS', 'VOID']);
  assert.equal(byCode.EL.count, 2, 'the same symbol drawn twice is one symbol, counted twice');
  assert.equal(byCode.BAL.count, 2);
  assert.equal(byCode.VOID.count, 1);
});

test('the same symbol under case/punctuation variants groups together', () => {
  const symbols = detectSymbols(
    [block('EL', 0.3, 0.3), block('el', 0.6, 0.3), block('E.L.', 0.4, 0.4)],
    { ontology: ONTOLOGY }
  );
  const el = symbols.filter((s) => s.abbreviation.replace(/\W/g, '') === 'EL');
  assert.equal(el.length, 1, '"EL", "el", "E.L." are one symbol');
  assert.equal(el[0].count, 3);
});

test('a code the ontology knows gets a suggested meaning; an unknown one is left for the user', () => {
  const byCode = Object.fromEntries(detectSymbols(PLAN, { ontology: ONTOLOGY }).map((s) => [s.abbreviation, s]));

  assert.equal(byCode.EL.resolved, true);
  assert.equal(byCode.EL.meaning, 'Lift', 'EL → Lift, via the configured alias');
  assert.equal(byCode.EL.buildingElementTypeCode, 'lift');

  assert.equal(byCode.VOID.resolved, false, 'nothing in the ontology means VOID');
  assert.equal(byCode.VOID.buildingElementTypeCode, null);
});

test('an ALREADY-APPROVED symbol is never re-proposed', () => {
  const knowledge = parseKnowledge({
    legend: [{ abbreviation: 'EL', meaning: 'Lift', approved: true, source: 'user' }],
  });
  const codes = detectSymbols(PLAN, { ontology: ONTOLOGY, knowledge }).map((s) => s.abbreviation);
  assert.ok(!codes.includes('EL'), 'the settled symbol is not asked about again');
  assert.deepEqual(codes.sort(), ['BAL', 'STAIRS', 'VOID']);
});

test('once approved, symbols classify consistently and are NEVER reclassified', () => {
  // The user has approved all four — including a DELIBERATE project-specific choice that BAL is a
  // balcony and that on THIS project "EL" is a service void, not a lift.
  const knowledge = parseKnowledge({
    legend: [
      { abbreviation: 'EL', meaning: 'Void space', buildingElementTypeCode: 'balcony', approved: true, source: 'user' },
      { abbreviation: 'STAIRS', meaning: 'Staircase', approved: true, source: 'user' },
      { abbreviation: 'BAL', meaning: 'Balcony', approved: true, source: 'user' },
      { abbreviation: 'VOID', meaning: 'Balcony', approved: true, source: 'user' },
    ],
  });
  const classifier = new ClassificationService(ONTOLOGY);

  // Page 1 and page 2 use different instances of the same codes — the answer must not drift.
  for (const label of ['EL', 'STAIRS', 'BAL', 'VOID']) {
    const a = classifier.classify(label, knowledge);
    const b = classifier.classify(`${label} `, knowledge); // a second page's instance
    assert.equal(a.buildingElementTypeId, b.buildingElementTypeId, `${label} drifted between pages`);
    assert.equal(a.matchedBy, 'knowledge-legend', `${label} must come from the approved symbol, not a guess`);
  }

  // The human's decision is FINAL: "EL" is the balcony they chose, not the "Lift" the alias would
  // otherwise guess. The approved symbol overrides every heuristic and is never reclassified.
  assert.equal(classifier.classify('EL', knowledge).buildingElementTypeId, 't-balcony');
  assert.notEqual(
    classifier.classify('EL', null).buildingElementTypeId,
    classifier.classify('EL', knowledge).buildingElementTypeId,
    'without the approved symbol the alias would have guessed differently — which is exactly what approval prevents'
  );
});

test('title-block / revision text is not mistaken for a plan symbol', () => {
  const symbols = detectSymbols(
    [
      block('EL', 0.30, 0.30), // a real plan label
      block('REV', 0.85, 0.95), // in the title strip
      block('DRAWN', 0.85, 0.97),
    ],
    { ontology: ONTOLOGY, region: { x: 0, y: 0, width: 1, height: 0.9 }, excludeRegions: [{ x: 0.8, y: 0.9, width: 0.2, height: 0.1 }] }
  );
  assert.deepEqual(symbols.map((s) => s.abbreviation), ['EL']);
});

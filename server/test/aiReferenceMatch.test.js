// ASC 3D Takeoff — reference-based room detection.
//
// The user selects ONE room they trust, saves it as a reference, and asks for the rooms like it.
// Geometry does the searching (label code + shape + size + relative text position), BEFORE any
// model is consulted. The two things that must be true:
//
//   1. selecting a strata lot finds the OTHER strata lots.
//   2. no unrelated room (a corridor, a balcony, the lift) is detected.
//
// Proven on the same realistic multi-floor fixture the rest of the AI suite uses.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BlueprintAnalysisPipeline } from '../src/ai/pipeline/BlueprintAnalysisPipeline.js';
import { loadAiConfig } from '../src/ai/ai.config.js';
import { defaultKnowledge, parseKnowledge } from '../src/ai/knowledge/knowledgeSchema.js';
import { pngDataUrl } from './fixtures/png.js';
import { TYPICAL, PAGE, analysisInput } from './fixtures/stratatower.js';
import {
  buildSignature,
  compareSignatures,
  proposeSpacesFromReference,
} from '../src/ai/geometry/referenceMatch.js';

const CONFIG = loadAiConfig({ OCR_PROVIDER: 'auto', AI_MAX_RETRIES: '0' });
const IMAGE = pngDataUrl(PAGE.width, PAGE.height);

const APPROVED_LEGEND = parseKnowledge({
  ...defaultKnowledge(),
  legend: [
    { abbreviation: 'SL', meaning: 'Strata Lot', approved: true, source: 'user' },
    { abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' },
    { abbreviation: 'EL', meaning: 'Elevator', approved: true, source: 'user' },
    { abbreviation: 'ST', meaning: 'Staircase', approved: true, source: 'user' },
    { abbreviation: 'CORR', meaning: 'Corridor', approved: true, source: 'user' },
    { abbreviation: 'STO', meaning: 'Storage', approved: true, source: 'user' },
  ],
});

const analyse = (overrides = {}) =>
  new BlueprintAnalysisPipeline(CONFIG).run(
    analysisInput(TYPICAL, IMAGE, { knowledge: APPROVED_LEGEND, ...overrides })
  );

// The reference the user saves is one detected room: its polygon (page-normalized) + its label.
async function referenceFor(rawLabel) {
  const base = await analyse();
  const room = base.proposals.find((p) => p.rawLabel === rawLabel);
  assert.ok(room, `fixture did not yield ${rawLabel}`);
  return { points: room.points, label: room.rawLabel };
}

// ---------------------------------------------------------------------------

test('selecting a strata lot detects the OTHER strata lots — and nothing else', async () => {
  const reference = await referenceFor('SL 501');
  const result = await analyse({ reference });

  const labels = result.proposals.map((p) => p.rawLabel).filter(Boolean).sort();

  // Every other strata lot is found…
  for (const lot of ['SL 502', 'SL 503', 'SL 504']) {
    assert.ok(labels.includes(lot), `expected ${lot}; got ${labels.join(', ')}`);
  }
  // …the reference itself is not re-proposed (the user already has it)…
  assert.ok(!labels.includes('SL 501'), 'the reference room must not be re-proposed');
  // …and NO unrelated room is detected.
  for (const other of ['CORR', 'B', 'EL', 'ST', 'STO']) {
    assert.ok(!labels.includes(other), `${other} is not a strata lot and must not be detected`);
  }
  // Only the three sibling lots came back.
  assert.equal(result.proposals.length, 3);
});

test('the detected lots stay PENDING and are attributed to traced geometry, not a model', async () => {
  const reference = await referenceFor('SL 501');
  const result = await analyse({ reference });

  assert.ok(result.proposals.length > 0);
  for (const proposal of result.proposals) {
    assert.equal(proposal.status, 'PENDING', 'reference detection still commits nothing');
    assert.equal(proposal.source, 'geometry-reference');
    assert.ok(proposal.derivedFrom.geometry, 'the boundary is the drawing’s own traced wall lines');
  }
  // With no model connected, the search was done by geometry and reported as such.
  assert.ok(result.warnings.some((w) => /Reference match/i.test(w)));
});

test('the reference fingerprint carries every part the requirement lists', () => {
  const sig = buildSignature({
    points: [
      { x: 0.1, y: 0.1 },
      { x: 0.4, y: 0.1 },
      { x: 0.4, y: 0.42 },
      { x: 0.1, y: 0.42 },
    ],
    label: 'SL 501',
    blocks: [{ text: 'SL 501', bbox: { x: 0.22, y: 0.24, width: 0.05, height: 0.02 }, confidence: 1 }],
    segments: [],
  });

  assert.equal(sig.labelKey, 'SL', 'the label code, number stripped');
  assert.ok(sig.area > 0, 'room size');
  assert.equal(sig.vertexCount, 4, 'polygon shape');
  assert.ok(sig.compactness > 0, 'scale-free shape signature');
  assert.ok(sig.textOffset, 'relative text position of the label inside the room');
  assert.equal(sig.wallThickness, null, 'single-line CAD → wall thickness unmeasurable, not zero');
  assert.equal(sig.symbolCount, 0);
  assert.equal(sig.dimensionCount, 0);
});

test('the label code is a hard gate: a corridor never matches a strata lot', () => {
  const lot = buildSignature({ points: rect(0.1, 0.1, 0.4, 0.42), label: 'SL 501' });
  const corridor = buildSignature({ points: rect(0.1, 0.44, 0.7, 0.52), label: 'CORR' });

  const verdict = compareSignatures(lot, corridor);
  assert.equal(verdict.verdict, 'reject');
  assert.match(verdict.reason, /different or missing label code/i);
});

test('a LABELLED reference never matches an unlabelled off-cut — that is how false positives are kept out', () => {
  // The trap: the notch of an L-shaped lot is the same size as a balcony. Geometry alone cannot
  // tell it from a real room, so a labelled reference refuses an unlabelled twin.
  const ref = buildSignature({ points: rect(0.1, 0.1, 0.4, 0.42), label: 'SL 501' });
  const offcut = buildSignature({ points: rect(0.5, 0.1, 0.8, 0.42), label: '' }); // identical size/shape, no label

  assert.equal(compareSignatures(ref, offcut).verdict, 'reject');
});

test('an UNLABELLED reference matches geometry twins — the only signal it has is shape', () => {
  const ref = buildSignature({ points: rect(0.1, 0.1, 0.4, 0.42), label: '' });
  const twin = buildSignature({ points: rect(0.5, 0.1, 0.8, 0.42), label: '' });

  assert.notEqual(compareSignatures(ref, twin).verdict, 'reject');
});

function rect(x1, y1, x2, y2) {
  return [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x2, y: y2 },
    { x: x1, y: y2 },
  ];
}

test('proposeSpacesFromReference skips the reference room itself', () => {
  const refPoints = rect(0.1, 0.1, 0.4, 0.42);
  const twinPoints = rect(0.5, 0.1, 0.8, 0.42);
  const faces = [
    { points: refPoints, holes: [], centroid: { x: 0.25, y: 0.26 }, area: 0.096 },
    { points: twinPoints, holes: [], centroid: { x: 0.65, y: 0.26 }, area: 0.096 },
  ];
  // Both rooms carry the same "SL" code, so the twin is a real match; the identical reference face
  // is the one that must be dropped.
  const blocks = [
    { text: 'SL 501', bbox: { x: 0.23, y: 0.25, width: 0.05, height: 0.02 }, confidence: 1 },
    { text: 'SL 502', bbox: { x: 0.63, y: 0.25, width: 0.05, height: 0.02 }, confidence: 1 },
  ];
  const { spaces } = proposeSpacesFromReference({
    reference: { points: refPoints, label: 'SL 501' },
    faces,
    blocks,
    segments: [],
  });
  assert.equal(spaces.length, 1, 'the identical reference face is excluded; the twin remains');
  assert.equal(spaces[0].label, 'SL 502');
});

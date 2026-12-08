// ASC 3D Takeoff — accuracy improvements to the EXISTING pipeline (final accuracy sprint).
//
// No new architecture: these harden the algorithms already in place — OCR normalization, the
// dimension/label filter, and the boundary engine's gap handling — and each is proven here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOcrResult } from '../src/ai/ocr/OcrProvider.js';
import { isSpaceLabel, proposeSpacesFromLabels } from '../src/ai/geometry/labelSpaces.js';
import { extractBoundaries } from '../src/ai/geometry/boundaryEngine.js';

// ===========================================================================
// OCR: prevent duplicate reads
// ===========================================================================

test('OCR drops a DUPLICATE read — same text at the same place, keeping the stronger one', () => {
  const result = normalizeOcrResult({
    engine: 'test',
    page: 1,
    width: 1000,
    height: 1000,
    blocks: [
      { text: 'SL 104', confidence: 0.7, pixelBbox: { x: 100, y: 100, width: 80, height: 20 } },
      { text: 'SL 104', confidence: 0.95, pixelBbox: { x: 102, y: 101, width: 80, height: 20 } }, // the same label, again
    ],
  });

  assert.equal(result.blocks.length, 1, 'the doubled read collapses to one');
  assert.equal(result.blocks[0].confidence, 0.95, 'and the more confident reading is kept');
});

test('OCR keeps two IDENTICAL labels that are in different places (two balconies both "B")', () => {
  const result = normalizeOcrResult({
    engine: 'test',
    page: 1,
    width: 1000,
    height: 1000,
    blocks: [
      { text: 'B', confidence: 0.9, pixelBbox: { x: 100, y: 100, width: 20, height: 20 } },
      { text: 'B', confidence: 0.9, pixelBbox: { x: 800, y: 700, width: 20, height: 20 } },
    ],
  });
  assert.equal(result.blocks.length, 2, 'same text, different rooms — not a duplicate');
});

// ===========================================================================
// Dimensions vs room labels
// ===========================================================================

test('dimension annotations that carry a letter are NOT room labels', () => {
  for (const dim of ['Ø150', '150 DIA', '1500 CRS', '3 TYP', '200 c/c']) {
    assert.equal(isSpaceLabel(dim), false, `"${dim}" is a dimension, not a label`);
  }
  // …and real labels that merely start with a number are untouched.
  for (const label of ['SL 104', '3 BEDROOM', 'B', 'PLANT ROOM', 'UNIT 12']) {
    assert.equal(isSpaceLabel(label), true, `"${label}" is a real label`);
  }
});

test('a read too uncertain to trust does not get to NAME a room', () => {
  const block = (text, x, confidence) => ({
    id: text + x,
    text,
    confidence,
    bbox: { x, y: 0.5, width: 0.05, height: 0.02 },
  });
  const faces = extractBoundaries([
    { a: { x: 0.1, y: 0.1 }, b: { x: 0.9, y: 0.1 } },
    { a: { x: 0.9, y: 0.1 }, b: { x: 0.9, y: 0.9 } },
    { a: { x: 0.9, y: 0.9 }, b: { x: 0.1, y: 0.9 } },
    { a: { x: 0.1, y: 0.9 }, b: { x: 0.1, y: 0.1 } },
  ]).regions;

  // A confident label names the room; a near-zero-confidence garbage read does not.
  const named = proposeSpacesFromLabels({ blocks: [block('OFFICE', 0.5, 0.9)], faces });
  assert.ok(named.some((s) => s.label === 'OFFICE'));

  const garbage = proposeSpacesFromLabels({ blocks: [block('0FÏCE', 0.5, 0.12)], faces });
  assert.ok(!garbage.some((s) => s.label === '0FÏCE'), 'a 0.12-confidence read must not label a measurement');
});

// ===========================================================================
// Boundary: close a near-miss T-junction the old gap-bridge could not
// ===========================================================================

const seg = (x1, y1, x2, y2) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });

// A closed box with an internal partition that stops just SHORT of the top wall's middle — a wall
// that ends a hair before the wall it should T into. There is no dangling PARTNER for it, so the
// old dangling-to-dangling bridge cannot close it; endpoint-to-edge snapping does.
const PARTITIONED_ROOM = [
  seg(0.1, 0.1, 0.9, 0.1), // top
  seg(0.9, 0.1, 0.9, 0.9), // right
  seg(0.9, 0.9, 0.1, 0.9), // bottom
  seg(0.1, 0.9, 0.1, 0.1), // left
  seg(0.5, 0.9, 0.5, 0.118), // partition, stopping 0.018 short of the top (within gap tolerance)
];

test('a wall that stops just short of another wall is snapped closed — two rooms, not one open box', () => {
  const { regions } = extractBoundaries(PARTITIONED_ROOM);
  assert.equal(regions.length, 2, 'the partition was completed, splitting the box into two rooms');
});

test('a wall that stops FAR short is left alone — snapping does not invent connections', () => {
  const farShort = PARTITIONED_ROOM.map((s, i) => (i === 4 ? seg(0.5, 0.9, 0.5, 0.4) : s));
  const { regions } = extractBoundaries(farShort);
  assert.equal(regions.length, 1, 'a partition 0.3 away is not snapped — it stays one room');
});

test('a plan whose walls already meet is unchanged by snapping (no regression)', () => {
  const clean = [
    seg(0.1, 0.1, 0.9, 0.1),
    seg(0.9, 0.1, 0.9, 0.9),
    seg(0.9, 0.9, 0.1, 0.9),
    seg(0.1, 0.9, 0.1, 0.1),
    seg(0.5, 0.1, 0.5, 0.9), // partition meeting both walls exactly
  ];
  const { regions } = extractBoundaries(clean);
  assert.equal(regions.length, 2);
});

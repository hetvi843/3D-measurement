// Tests for canvas coordinate + boundary-resize helpers (Sprint 2, Tasks 5/6).
// Run: node --test test/canvasCoords.test.js

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  screenToImage,
  imageToScreen,
  normalizeRect,
  resizeRect,
  handlePoint,
} from '../src/utils/canvasCoords.js';

const near = (a, b, t = 1e-6) => assert.ok(Math.abs(a - b) <= t, `${a} ≈ ${b}`);

test('screen↔image round-trips at any pan/zoom (no drift)', () => {
  for (const scale of [0.1, 0.37, 1, 2.5, 5]) {
    for (const stagePos of [{ x: 0, y: 0 }, { x: 137, y: -88 }]) {
      const img = { x: 421.7, y: 88.3 };
      const screen = imageToScreen(img, stagePos, scale);
      const back = screenToImage(screen, stagePos, scale);
      near(back.x, img.x);
      near(back.y, img.y);
    }
  }
});

test('screenToImage subtracts pan then divides by zoom', () => {
  const r = screenToImage({ x: 120, y: 40 }, { x: 20, y: 10 }, 2);
  near(r.x, 50); // (120-20)/2
  near(r.y, 15); // (40-10)/2
});

test('normalizeRect fixes inverted rects', () => {
  const r = normalizeRect({ x: 100, y: 100, width: -40, height: -20 });
  assert.deepEqual(r, { x: 60, y: 80, width: 40, height: 20 });
});

test('handlePoint returns each corner', () => {
  const b = { x: 10, y: 20, width: 100, height: 50 };
  assert.deepEqual(handlePoint(b, 'nw'), { x: 10, y: 20 });
  assert.deepEqual(handlePoint(b, 'ne'), { x: 110, y: 20 });
  assert.deepEqual(handlePoint(b, 'se'), { x: 110, y: 70 });
  assert.deepEqual(handlePoint(b, 'sw'), { x: 10, y: 70 });
});

test('resizeRect: dragging SE corner grows width/height, keeps NW fixed', () => {
  const b = { x: 10, y: 20, width: 100, height: 50 };
  const r = resizeRect(b, 'se', { x: 160, y: 100 });
  assert.deepEqual(r, { x: 10, y: 20, width: 150, height: 80 });
});

test('resizeRect: dragging NW corner keeps SE fixed', () => {
  const b = { x: 10, y: 20, width: 100, height: 50 }; // SE = (110,70)
  const r = resizeRect(b, 'nw', { x: 30, y: 40 });
  assert.deepEqual(r, { x: 30, y: 40, width: 80, height: 30 });
});

test('resizeRect: crossing the opposite edge flips without inverting', () => {
  const b = { x: 10, y: 20, width: 100, height: 50 }; // anchor SE = (110,70)
  const r = resizeRect(b, 'nw', { x: 200, y: 200 }); // dragged past SE → rect flips
  // Never produces a negative/collapsed rect…
  assert.ok(r.width >= 8 && r.height >= 8);
  // …and the fixed anchor corner (110,70) is preserved as a corner of the result.
  assert.equal(r.x, 110);
  assert.equal(r.y, 70);
});

test('resizeRect: enforces a minimum size', () => {
  const b = { x: 0, y: 0, width: 100, height: 100 };
  const r = resizeRect(b, 'se', { x: 1, y: 1 }, 8);
  assert.equal(r.width, 8);
  assert.equal(r.height, 8);
});

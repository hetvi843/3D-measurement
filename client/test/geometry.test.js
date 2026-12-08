// Verifies the measurement geometry engine against known dimensions and edge cases.
// Run: node --test test/  (from client/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  polygonAreaM2,
  polygonPerimeterM,
  distance,
  closestPointOnSegment,
  segmentsIntersect,
  isSelfIntersecting,
  dedupeConsecutive,
  ensureClockwise,
  signedAreaPx,
  findSnap,
  postProcessDetectedPolygons,
} from '../src/utils/geometry.js';

// Calibration: 100 px == 2000 mm  →  mmPerPixel = 20  →  meterPerPixel = 0.02
const meterPerPixel = 0.02;

test('known rectangle: 250x200 px @ 0.02 m/px = 20 m² area, 18 m perimeter', () => {
  const rect = [
    { x: 0, y: 0 },
    { x: 250, y: 0 },
    { x: 250, y: 200 },
    { x: 0, y: 200 },
  ];
  assert.equal(polygonAreaM2(rect, meterPerPixel), 20); // 5m x 4m
  assert.equal(polygonPerimeterM(rect, meterPerPixel), 18); // (5+4)*2
});

test('area is orientation-independent (CW vs CCW)', () => {
  const cw = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];
  const ccw = [...cw].reverse();
  assert.equal(polygonAreaM2(cw, meterPerPixel), polygonAreaM2(ccw, meterPerPixel));
});

test('right triangle area = 1/2 b*h', () => {
  const tri = [
    { x: 0, y: 0 },
    { x: 300, y: 0 },
    { x: 0, y: 400 },
  ];
  // 6m x 8m legs → 24 m²
  assert.equal(polygonAreaM2(tri, meterPerPixel), 24);
});

test('degenerate polygons return 0', () => {
  assert.equal(polygonAreaM2([{ x: 0, y: 0 }, { x: 1, y: 1 }], meterPerPixel), 0);
  assert.equal(polygonAreaM2([], meterPerPixel), 0);
});

test('closestPointOnSegment projects and clamps', () => {
  const a = { x: 0, y: 0 };
  const b = { x: 10, y: 0 };
  assert.deepEqual(closestPointOnSegment({ x: 5, y: 5 }, a, b).point, { x: 5, y: 0 });
  // clamps beyond the segment end
  assert.deepEqual(closestPointOnSegment({ x: 20, y: 5 }, a, b).point, { x: 10, y: 0 });
});

test('segmentsIntersect detects a crossing and a non-crossing', () => {
  assert.equal(
    segmentsIntersect({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }),
    true
  );
  assert.equal(
    segmentsIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 5 }, { x: 1, y: 5 }),
    false
  );
});

test('isSelfIntersecting flags a bow-tie but not a square', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];
  const bowtie = [
    { x: 0, y: 0 },
    { x: 10, y: 10 },
    { x: 10, y: 0 },
    { x: 0, y: 10 },
  ];
  assert.equal(isSelfIntersecting(square), false);
  assert.equal(isSelfIntersecting(bowtie), true);
});

test('dedupeConsecutive removes duplicates and the wrap duplicate', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 0 }, // wrap dup
  ];
  assert.equal(dedupeConsecutive(pts).length, 3);
});

test('ensureClockwise normalizes winding (positive signed area)', () => {
  const ccw = [
    { x: 0, y: 0 },
    { x: 0, y: 10 },
    { x: 10, y: 10 },
    { x: 10, y: 0 },
  ];
  assert.ok(signedAreaPx(ensureClockwise(ccw)) > 0);
});

test('findSnap prefers a nearby endpoint within tolerance', () => {
  const polys = [{ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }];
  const snap = findSnap({ x: 102, y: 2 }, polys, 8, { endpoint: true, edge: true });
  assert.equal(snap.type, 'endpoint');
  assert.deepEqual(snap.point, { x: 100, y: 0 });
});

test('findSnap falls back to an edge when no endpoint is close', () => {
  const polys = [{ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }];
  const snap = findSnap({ x: 50, y: 3 }, polys, 8, { endpoint: true, edge: true });
  assert.equal(snap.type, 'edge');
  assert.deepEqual(snap.point, { x: 50, y: 0 });
});

test('findSnap returns null when nothing is within tolerance', () => {
  const polys = [{ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }];
  assert.equal(findSnap({ x: 500, y: 500 }, polys, 8), null);
});

test('postProcessDetectedPolygons drops tiny artifacts and near-duplicates', () => {
  const big = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200 }, { x: 0, y: 200 }];
  const dupOfBig = big.map((p) => ({ x: p.x + 1, y: p.y + 1 }));
  const tiny = [{ x: 5, y: 5 }, { x: 8, y: 5 }, { x: 8, y: 8 }];
  const out = postProcessDetectedPolygons([
    { points: big, roomName: 'A' },
    { points: dupOfBig, roomName: 'A-dup' },
    { points: tiny, roomName: 'tiny' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].roomName, 'A');
});

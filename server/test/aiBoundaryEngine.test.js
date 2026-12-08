// ASC 3D Takeoff — boundary detection engine (TASK 10 / TASK 17).
//
// Verifies the planar-subdivision pipeline on geometry with known answers: closed polygons,
// wall lines, line continuity across gaps, outer perimeter, holes and courtyards, and the
// "ignore text / dimensions / symbols" filter.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractBoundaries,
  filterWallSegments,
  splitAtIntersections,
  buildGraph,
  bridgeGaps,
  regionContaining,
} from '../src/ai/geometry/boundaryEngine.js';

const seg = (x1, y1, x2, y2) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });

const ROOM = [
  seg(0.1, 0.1, 0.9, 0.1),
  seg(0.9, 0.1, 0.9, 0.9),
  seg(0.9, 0.9, 0.1, 0.9),
  seg(0.1, 0.9, 0.1, 0.1),
];

test('closes a single rectangular room and reports its outer perimeter', () => {
  const result = extractBoundaries(ROOM);

  assert.equal(result.regions.length, 1);
  // 0.8 × 0.8 of the normalized region.
  assert.ok(Math.abs(result.regions[0].area - 0.64) < 1e-6, `area was ${result.regions[0].area}`);
  assert.equal(result.regions[0].points.length, 4);
  assert.equal(result.outerPerimeter.length, 4);
});

test('splits a shared wall into two rooms (minimal cycles, not bounding boxes)', () => {
  const result = extractBoundaries([...ROOM, seg(0.5, 0.1, 0.5, 0.9)]);

  assert.equal(result.regions.length, 2);
  for (const region of result.regions) {
    assert.ok(Math.abs(region.area - 0.32) < 1e-6, `expected each half to be 0.32, got ${region.area}`);
  }
});

test('a wall crossing another mid-span is split at the crossing (proper planar graph)', () => {
  // A "+" inside the room: neither divider ends on the other, they cross.
  const crossing = [...ROOM, seg(0.5, 0.1, 0.5, 0.9), seg(0.1, 0.5, 0.9, 0.5)];
  const result = extractBoundaries(crossing);

  assert.equal(result.regions.length, 4, 'a crossed pair of dividers makes four quadrants');
  for (const region of result.regions) {
    assert.ok(Math.abs(region.area - 0.16) < 1e-6);
  }
});

test('bridges a doorway-sized gap so the room still closes (line continuity)', () => {
  const withGap = [
    seg(0.1, 0.1, 0.9, 0.1),
    seg(0.9, 0.1, 0.9, 0.9),
    seg(0.9, 0.9, 0.1, 0.9),
    seg(0.1, 0.9, 0.1, 0.5),
    seg(0.1, 0.485, 0.1, 0.1), // a 0.015 break — a doorway or a broken scan line
  ];

  const result = extractBoundaries(withGap);
  assert.equal(result.regions.length, 1, 'the gap should be bridged and the room closed');
  assert.ok(result.regions[0].area > 0.6);
});

test('a gap wider than the tolerance is NOT bridged (no invented geometry)', () => {
  const wideGap = [
    seg(0.1, 0.1, 0.9, 0.1),
    seg(0.9, 0.1, 0.9, 0.9),
    seg(0.9, 0.9, 0.1, 0.9),
    seg(0.1, 0.9, 0.1, 0.6),
    seg(0.1, 0.3, 0.1, 0.1), // 0.30 break — far too wide to be a doorway
  ];

  const result = extractBoundaries(wideGap, { gapTolerance: 0.02 });
  assert.equal(result.regions.length, 0, 'an open outline must not be closed by guesswork');
});

test('an island inside a region punches a hole in it — and its interior is still a region', () => {
  // A lift/stair core in the middle of a floor plate, a lightwell, a service shaft: all the same
  // geometry. Two things are true at once, and both matter:
  //   1. the surrounding region is a RING — its area must be NET of the island
  //   2. the island's interior is itself an enclosed region (it may be a lift, or it may be a void)
  // Which of those it IS is a semantic question geometry cannot answer, so both are reported and
  // the user decides.
  const withIsland = [
    seg(0, 0, 1, 0), seg(1, 0, 1, 1), seg(1, 1, 0, 1), seg(0, 1, 0, 0),
    seg(0.4, 0.4, 0.6, 0.4), seg(0.6, 0.4, 0.6, 0.6), seg(0.6, 0.6, 0.4, 0.6), seg(0.4, 0.6, 0.4, 0.4),
  ];

  const result = extractBoundaries(withIsland);

  assert.equal(result.regions.length, 2, 'the surrounding ring AND the island interior');

  const ring = result.regions.find((r) => r.holes.length === 1);
  const island = result.regions.find((r) => r.holes.length === 0);
  assert.ok(ring && island);

  // The ring's area is NET of the island: 1.0 − 0.04 = 0.96. Getting this wrong over-measures
  // every floor by the size of its core.
  assert.ok(Math.abs(ring.area - 0.96) < 1e-6, `ring area was ${ring.area}`);
  assert.ok(Math.abs(island.area - 0.04) < 1e-6);

  assert.equal(result.holes.length, 1);
  // 0.2 × 0.2 = 0.04 of a 1.0 parent → 4%, below the 5% courtyard ratio → a shaft, not a courtyard.
  assert.equal(result.courtyards.length, 0);
});

test('a large void is classified as a courtyard', () => {
  const bigCourtyard = [
    seg(0, 0, 1, 0), seg(1, 0, 1, 1), seg(1, 1, 0, 1), seg(0, 1, 0, 0),
    seg(0.25, 0.25, 0.75, 0.25), seg(0.75, 0.25, 0.75, 0.75),
    seg(0.75, 0.75, 0.25, 0.75), seg(0.25, 0.75, 0.25, 0.25),
  ];

  const result = extractBoundaries(bigCourtyard);
  assert.equal(result.courtyards.length, 1);

  const parent = result.regions.find((r) => r.id === result.courtyards[0].parentId);
  assert.ok(parent, 'the courtyard names the region it was cut out of');
  assert.equal(parent.holes.length, 1);
});

test('ignores segments inside text / dimension / symbol boxes', () => {
  const noise = [
    seg(0.3, 0.3, 0.38, 0.3), // a dimension line living inside an OCR text box
    seg(0.31, 0.32, 0.36, 0.32),
  ];
  const excludeRects = [{ x: 0.28, y: 0.28, width: 0.12, height: 0.06 }];

  const kept = filterWallSegments([...ROOM, ...noise], { excludeRects, minSegmentLength: 0.008 });
  assert.equal(kept.length, 4, 'only the four wall lines survive');

  const result = extractBoundaries([...ROOM, ...noise], { excludeRects });
  assert.equal(result.regions.length, 1);
  assert.equal(result.stats.wallSegments, 4);
});

test('drops sub-noise-floor strokes (hatching, tick marks)', () => {
  const hatching = Array.from({ length: 5 }, (_, i) => seg(0.2 + i * 0.01, 0.2, 0.203 + i * 0.01, 0.203));
  const kept = filterWallSegments([...ROOM, ...hatching], { minSegmentLength: 0.008 });
  assert.equal(kept.length, 4);
});

test('welds endpoints that a scan left a fraction apart', () => {
  const sloppy = [
    seg(0.1, 0.1, 0.9, 0.1),
    seg(0.9012, 0.1008, 0.9, 0.9), // starts ~1.5 thousandths off the previous end
    seg(0.9, 0.9, 0.1, 0.9),
    seg(0.1, 0.9, 0.1, 0.1),
  ];
  const graph = buildGraph(splitAtIntersections(sloppy), 0.004);
  assert.equal(graph.nodes.length, 4, 'the near-coincident endpoints weld into one vertex');
});

test('bridgeGaps only joins dangling endpoints, never mid-wall vertices', () => {
  const graph = buildGraph(splitAtIntersections(ROOM), 0.004);
  const bridged = bridgeGaps(graph, 0.02);
  assert.equal(bridged, 0, 'a closed ring has no dangling ends to bridge');
});

test('regionContaining attaches a label to the smallest region that holds it', () => {
  const result = extractBoundaries([...ROOM, seg(0.5, 0.1, 0.5, 0.9)]);
  const left = regionContaining(result.regions, { x: 0.3, y: 0.5 });
  const right = regionContaining(result.regions, { x: 0.7, y: 0.5 });
  const outside = regionContaining(result.regions, { x: 0.95, y: 0.95 });

  assert.ok(left && right && left.id !== right.id);
  assert.equal(outside, null);
});

test('a label inside an island belongs to the ISLAND, not to the ring around it', () => {
  // The bug this pins down: a core labelled "EL" sits inside the corridor's face. If the parent
  // ring claimed the label, the lift would be named "corridor" and the lift itself would be lost.
  const withIsland = [
    seg(0, 0, 1, 0), seg(1, 0, 1, 1), seg(1, 1, 0, 1), seg(0, 1, 0, 0),
    seg(0.25, 0.25, 0.75, 0.25), seg(0.75, 0.25, 0.75, 0.75),
    seg(0.75, 0.75, 0.25, 0.75), seg(0.25, 0.75, 0.25, 0.25),
  ];
  const result = extractBoundaries(withIsland);

  const inner = regionContaining(result.regions, { x: 0.5, y: 0.5 });
  const outer = regionContaining(result.regions, { x: 0.1, y: 0.1 });

  assert.ok(inner, 'the island interior is a real region');
  assert.ok(outer, 'so is the ring around it');
  assert.notEqual(inner.id, outer.id);
  assert.equal(outer.holes.length, 1, 'and the ring is holed by the island');
});

test('is deterministic — the same segments always yield the same geometry', () => {
  const a = extractBoundaries([...ROOM, seg(0.5, 0.1, 0.5, 0.9)]);
  const b = extractBoundaries([...ROOM, seg(0.5, 0.1, 0.5, 0.9)]);
  assert.deepEqual(a.regions, b.regions);
});

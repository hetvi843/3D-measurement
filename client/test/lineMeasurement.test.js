// Verifies the measurement engine's OPEN PATH support: length maths, closed-vs-open geometry,
// snapping across both kinds, and the backward-compatibility guarantees that keep existing
// area measurements/exports bit-for-bit unchanged.
// Run: node --test test/  (from client/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pathLengthM,
  segmentLengthsM,
  polygonPerimeterM,
  edgeCount,
  dedupeConsecutive,
  findSnap,
  joinOpenPaths,
} from '../src/utils/geometry.js';
import {
  isLine,
  isClosed,
  isAreaBoundary,
  isLengthMeasurement,
  toSnapSource,
} from '../src/utils/measurementKind.js';
import { measurementDetail, buildDetailedExport } from '../src/utils/measurementExport.js';
import { computeRoomStats } from '../src/utils/measurementStats.js';
import { elementOf, UNCLASSIFIED, LENGTH_COLOR } from '../src/utils/measurementElement.js';

// Calibration: 100 px == 2000 mm  →  mmPerPixel = 20  →  meterPerPixel = 0.02
const meterPerPixel = 0.02;

// An L-shaped wall run: 250px east, then 200px south. 5 m + 4 m = 9 m, no area.
const openPath = [
  { x: 0, y: 0 },
  { x: 250, y: 0 },
  { x: 250, y: 200 },
];

const rect = [
  { x: 0, y: 0 },
  { x: 250, y: 0 },
  { x: 250, y: 200 },
  { x: 0, y: 200 },
];

// --- length maths -----------------------------------------------------------

test('open path length is the sum of its segments, with no wrap edge', () => {
  assert.equal(pathLengthM(openPath, meterPerPixel, false), 9); // 5m + 4m
});

test('the same vertices closed add the wrap edge back', () => {
  // Closing the L adds the hypotenuse: √(5² + 4²) = 6.4031...
  const closed = pathLengthM(openPath, meterPerPixel, true);
  assert.ok(Math.abs(closed - (9 + Math.hypot(5, 4))) < 1e-9);
});

test('polygonPerimeterM still equals the closed path length (one primitive, no drift)', () => {
  assert.equal(polygonPerimeterM(rect, meterPerPixel), pathLengthM(rect, meterPerPixel, true));
  assert.equal(polygonPerimeterM(rect, meterPerPixel), 18); // unchanged: (5+4)*2
});

test('segment lengths are reported per segment, in vertex order', () => {
  assert.deepEqual(segmentLengthsM(openPath, meterPerPixel, false), [5, 4]);
  // Closed: the ring's four sides.
  assert.deepEqual(segmentLengthsM(rect, meterPerPixel, true), [5, 4, 5, 4]);
  // Open, same vertices: three sides — the wrap edge is NOT invented.
  assert.deepEqual(segmentLengthsM(rect, meterPerPixel, false), [5, 4, 5]);
});

test('edgeCount: a ring has one edge per vertex, a path has one fewer', () => {
  assert.equal(edgeCount(rect, true), 4);
  assert.equal(edgeCount(rect, false), 3);
  assert.equal(edgeCount([{ x: 0, y: 0 }], false), 0); // a lone vertex spans nothing
});

test('a two-point path is a valid measurement (a single wall)', () => {
  const wall = [{ x: 0, y: 0 }, { x: 250, y: 0 }];
  assert.equal(pathLengthM(wall, meterPerPixel, false), 5);
  assert.deepEqual(segmentLengthsM(wall, meterPerPixel, false), [5]);
});

test('length is deterministic and calibration-driven (recalibrating rescales exactly)', () => {
  assert.equal(pathLengthM(openPath, 0.04, false), 18); // double m/px → double length
  assert.equal(pathLengthM(openPath, 0, false), 0); // uncalibrated → no length claimed
});

// --- open vs closed cleanup -------------------------------------------------

test('dedupe keeps an open path that ends where it started, but closes a ring', () => {
  const loop = [...rect, { x: 0.2, y: 0.2 }]; // final vertex ≈ the first
  // Ring: the wrap edge already implies it, so the duplicate goes.
  assert.equal(dedupeConsecutive(loop, 0.5, true).length, 4);
  // Path: that final vertex is a real destination — dropping it would shorten the run.
  assert.equal(dedupeConsecutive(loop, 0.5, false).length, 5);
});

test('dedupe defaults to closed, so existing polygon callers are unchanged', () => {
  const loop = [...rect, { x: 0.2, y: 0.2 }];
  assert.deepEqual(dedupeConsecutive(loop, 0.5), dedupeConsecutive(loop, 0.5, true));
});

test('finishing absorbs the double-click duplicate, jitter and all', () => {
  // A double-click delivers two clicks before dblclick, so the last vertex arrives twice —
  // and the pointer usually drifts a pixel between them. At scale 1 the finalize epsilon is
  // 3 screen px, so the drifted duplicate collapses instead of leaving a stub segment.
  const eps = Math.max(0.5, 3 / 1);
  const withJitter = [...openPath, { x: 251.4, y: 201.2 }]; // ≈ the final vertex, +jitter
  const clean = dedupeConsecutive(withJitter, eps, false);
  assert.equal(clean.length, 3, 'the jittered duplicate must not become its own segment');
  assert.equal(pathLengthM(clean, meterPerPixel, false), 9);
});

test('finishing still keeps deliberately short segments apart when zoomed in', () => {
  // Zoomed to 5×, 3 screen px = 0.6 image px — a 4 px segment the user can clearly see is
  // theirs to keep. The epsilon must scale with zoom, not swallow real detail.
  const eps = Math.max(0.5, 3 / 5);
  const shortStep = [{ x: 0, y: 0 }, { x: 250, y: 0 }, { x: 254, y: 0 }];
  assert.equal(dedupeConsecutive(shortStep, eps, false).length, 3);
});

// --- snapping ---------------------------------------------------------------

test('snapping treats an open source as open: no phantom closing edge', () => {
  // The straight line between the L's two loose ends passes near (125, 100). A closed ring
  // would offer an edge snap there; an open path must not.
  const probe = { x: 125, y: 100 };
  const asOpen = findSnap(probe, [{ points: openPath, closed: false }], 8, {
    endpoint: false,
    intersection: false,
    edge: true,
  });
  assert.equal(asOpen, null, 'an open path must not snap to an edge it does not have');

  const asClosed = findSnap(probe, [{ points: openPath, closed: true }], 8, {
    endpoint: false,
    intersection: false,
    edge: true,
  });
  assert.ok(asClosed, 'the same vertices closed DO have that edge');
  assert.equal(asClosed.type, 'edge');
});

test('sources default to closed, so existing findSnap callers are unchanged', () => {
  const probe = { x: 125, y: 100 };
  const bare = findSnap(probe, [{ points: openPath }], 8, { endpoint: false, intersection: false });
  assert.ok(bare, 'a source without an explicit `closed` is treated as a ring, as before');
});

test('line vertices are snap targets: a path corner can be traced onto', () => {
  const line = { type: 'polyline', points: openPath };
  const hit = findSnap({ x: 252, y: 2 }, [toSnapSource(line)], 8, {});
  assert.ok(hit);
  assert.equal(hit.type, 'endpoint');
  assert.deepEqual(hit.point, { x: 250, y: 0 });
});

test('an endpoint still wins over an edge within tolerance (osnap tiering preserved)', () => {
  const hit = findSnap({ x: 1, y: 1 }, [{ points: rect, closed: true }], 8, {});
  assert.equal(hit.type, 'endpoint');
});

test('a path crossing a polygon still yields an intersection snap', () => {
  // A horizontal path through the rectangle's left edge at y = 100 → crosses at (0, 100).
  const crossing = [{ x: -50, y: 100 }, { x: 50, y: 100 }];
  const hit = findSnap({ x: 2, y: 100 }, [
    { points: rect, closed: true },
    { points: crossing, closed: false },
  ], 6, { endpoint: false, edge: false, intersection: true });
  assert.ok(hit);
  assert.equal(hit.type, 'intersection');
  assert.ok(Math.abs(hit.point.x - 0) < 1e-6 && Math.abs(hit.point.y - 100) < 1e-6);
});

// --- merging paths ("stop anywhere, continue later, merge later") -----------

const A = [{ x: 0, y: 0 }, { x: 100, y: 0 }]; // runs east, ends at (100,0)
const B = [{ x: 100, y: 0 }, { x: 100, y: 50 }]; // starts at (100,0), runs south

test('merge: A.end meets B.start — joined end to end, seam vertex not duplicated', () => {
  const join = joinOpenPaths(A, B, 1);
  assert.ok(join);
  assert.deepEqual(join.points, [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 50 },
  ]);
});

test('merge: every orientation produces the same run (order and direction cannot matter)', () => {
  const expected = 150; // 100 px + 50 px
  const lengthOf = (join) => pathLengthM(join.points, 1, false);

  // A.end ↔ B.start
  assert.equal(lengthOf(joinOpenPaths(A, B, 1)), expected);
  // A.end ↔ B.end  (B reversed)
  assert.equal(lengthOf(joinOpenPaths(A, [...B].reverse(), 1)), expected);
  // A.start ↔ B.start  (A reversed)
  assert.equal(lengthOf(joinOpenPaths([...A].reverse(), B, 1)), expected);
  // A.start ↔ B.end  (both reversed)
  assert.equal(lengthOf(joinOpenPaths([...A].reverse(), [...B].reverse(), 1)), expected);
});

test('merge: the joined run is continuous — no zero-length or jump segments', () => {
  const { points } = joinOpenPaths(A, [...B].reverse(), 1);
  const segs = segmentLengthsM(points, 1, false);
  assert.deepEqual(segs, [100, 50]);
  assert.ok(segs.every((s) => s > 0), 'a seam must not leave a zero-length segment');
});

test('merge: paths that do not meet are left alone', () => {
  const far = [{ x: 500, y: 500 }, { x: 600, y: 500 }];
  assert.equal(joinOpenPaths(A, far, 12), null);
});

test('merge: a near-miss within tolerance still joins, snapping the seam closed', () => {
  const nearly = [{ x: 103, y: 2 }, { x: 103, y: 50 }]; // ~3.6 px from A.end
  const join = joinOpenPaths(A, nearly, 12);
  assert.ok(join, 'a hand-placed joint within tolerance should merge');
  assert.equal(join.points.length, 3, 'the seam collapses to a single vertex');
});

test('merge: refuses a degenerate path (nothing to join)', () => {
  assert.equal(joinOpenPaths(A, [{ x: 100, y: 0 }], 12), null);
  assert.equal(joinOpenPaths([], B, 12), null);
});

test('merge: neither input is mutated', () => {
  const a = [...A];
  const b = [...B].reverse();
  const aCopy = JSON.parse(JSON.stringify(a));
  const bCopy = JSON.parse(JSON.stringify(b));
  joinOpenPaths(a, b, 1);
  assert.deepEqual(a, aCopy, 'merging must not reorder the source measurement');
  assert.deepEqual(b, bCopy);
});

// --- measurement kind predicates -------------------------------------------

test('kind predicates: a polyline is a line, everything else stays a polygon', () => {
  const line = { type: 'polyline', points: openPath };
  const poly = { type: 'polygon', points: rect };
  assert.ok(isLine(line) && !isClosed(line));
  assert.ok(!isLine(poly) && isClosed(poly));
  assert.ok(isAreaBoundary(poly) && !isAreaBoundary(line));
  assert.ok(isLengthMeasurement(line) && !isLengthMeasurement(poly));
});

test('a measurement with no type is treated as a polygon (pre-existing data)', () => {
  const legacy = { points: rect }; // saved before `type` was ever written
  assert.ok(isClosed(legacy), 'legacy geometry must keep its closed-ring meaning');
  assert.ok(!isLine(legacy));
});

// --- export / stats ---------------------------------------------------------

const roomWith = (measurements) => ({
  name: 'Ground Floor',
  calibration: { floor: { mmPerPixel: 20 } },
  measurements: { floor: measurements },
});

test('export: a length measurement reports length, zero area, and per-segment objects', () => {
  const d = measurementDetail(roomWith([]), { id: 'l1', type: 'polyline', points: openPath }, {
    mpp: meterPerPixel,
  });
  assert.equal(d.measurementType, 'length');
  assert.equal(d.isLine, true);
  assert.equal(d.area, 0, 'a wall run encloses no area');
  assert.equal(d.totalLength, 9);
  assert.equal(d.perimeter, 9, 'the existing Perimeter column carries the total run');
  assert.equal(d.volume, null);
  assert.deepEqual(d.objects.map((o) => o.name), ['Segment 1', 'Segment 2']);
  assert.deepEqual(d.objects.map((o) => o.length), [5, 4]);
});

test('export: an area measurement is completely unchanged by the line support', () => {
  const d = measurementDetail(roomWith([]), { id: 'p1', type: 'polygon', points: rect }, {
    mpp: meterPerPixel,
  });
  assert.equal(d.measurementType, 'area');
  assert.equal(d.isLine, false);
  assert.equal(d.area, 20);
  assert.equal(d.perimeter, 18);
  assert.deepEqual(d.objects.map((o) => o.name), ['Side 1', 'Side 2', 'Side 3', 'Side 4']);
});

test('export: segment lengths re-add to the reported total (surveyor can verify)', () => {
  const d = measurementDetail(roomWith([]), { id: 'l1', type: 'polyline', points: openPath }, {
    mpp: meterPerPixel,
  });
  const readded = d.objects.reduce((s, o) => s + o.length, 0);
  assert.ok(Math.abs(readded - d.totalLength) < 1e-9);
});

test('export totals keep length apart from area and perimeter', () => {
  const { grandTotal } = buildDetailedExport([
    roomWith([
      { id: 'p1', type: 'polygon', points: rect },
      { id: 'l1', type: 'polyline', points: openPath },
    ]),
  ]);
  assert.equal(grandTotal.count, 2);
  assert.equal(grandTotal.area, 20, 'the path adds nothing to area');
  assert.equal(grandTotal.lineLength, 9);
  assert.equal(grandTotal.lineCount, 1);
});

test('stats: a line cannot leak into any area figure', () => {
  const withLine = computeRoomStats(
    roomWith([
      { id: 'p1', type: 'polygon', points: rect },
      { id: 'l1', type: 'polyline', points: openPath },
    ])
  );
  const areaOnly = computeRoomStats(roomWith([{ id: 'p1', type: 'polygon', points: rect }]));

  assert.equal(withLine.grossArea, areaOnly.grossArea);
  assert.equal(withLine.netArea, areaOnly.netArea);
  assert.equal(withLine.perimeter, areaOnly.perimeter, 'ring perimeter must not absorb the run');
  assert.equal(withLine.spaceCount, areaOnly.spaceCount, 'a wall run is not a space');
  assert.equal(withLine.lineLength, 9);
  assert.equal(withLine.lineCount, 1);
});

test('backward compatibility: a project with no lines produces identical stats', () => {
  const s = computeRoomStats(roomWith([{ id: 'p1', type: 'polygon', points: rect }]));
  assert.equal(s.grossArea, 20);
  assert.equal(s.netArea, 20);
  assert.equal(s.perimeter, 18);
  assert.equal(s.lineLength, 0);
  assert.equal(s.lineCount, 0);
});

test('an uncalibrated line reports no length rather than pixel counts', () => {
  const d = measurementDetail(
    { name: 'x', measurements: { floor: [] } },
    { id: 'l1', type: 'polyline', points: openPath },
    { mpp: null }
  );
  assert.equal(d.calibrated, false);
  assert.equal(d.totalLength, 0);
});

// --- default colour ---------------------------------------------------------
// Length and Area are told apart at a glance by their DEFAULT colour. It is a fallback only:
// a colour on the measurement always wins, so nothing the user (or an element type) chose is
// ever overridden, and Area's default is untouched.

test('an unclassified length defaults to the length colour, an unclassified area does not', () => {
  assert.equal(elementOf({ type: 'polyline', points: openPath }).color, LENGTH_COLOR);
  assert.equal(elementOf({ type: 'polygon', points: rect }).color, UNCLASSIFIED.color);
  assert.notEqual(LENGTH_COLOR, UNCLASSIFIED.color, 'the two kinds must not share a colour');
});

test('a chosen colour always wins over the default, for both kinds', () => {
  assert.equal(elementOf({ type: 'polyline', points: openPath, color: '#123456' }).color, '#123456');
  assert.equal(elementOf({ type: 'polygon', points: rect, color: '#123456' }).color, '#123456');
});

test('a classified length keeps its element colour and name', () => {
  const el = elementOf({
    type: 'polyline',
    points: openPath,
    buildingElementTypeId: 't1',
    buildingElementName: 'Exterior Wall',
    color: '#0ea5e9',
  });
  assert.equal(el.color, '#0ea5e9');
  assert.equal(el.name, 'Exterior Wall');
});

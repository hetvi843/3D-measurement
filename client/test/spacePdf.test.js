// ASC 3D Takeoff — per-Space PDF: which Spaces print, what goes on each page, and how it is
// styled. The renderer itself is Konva (exercised in the browser); these are the rules that
// decide what it is handed (TASK 1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { printableSpaces, spaceMeasurements } from '../src/utils/spacePdf.js';
import { measurementStyle, measurementLabel } from '../src/utils/measurementStyle.js';

const ring = (id, extra = {}) => ({
  id,
  type: 'polygon',
  isRoomBoundary: true,
  points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
  ...extra,
});
const path = (id, extra = {}) => ({
  id,
  type: 'polyline',
  closed: false,
  points: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
  ...extra,
});
const room = (id, name, floorPageId, floor) => ({
  id,
  name,
  floorPageId,
  calibration: { floor: { mmPerPixel: 1000 } },
  measurements: { floor },
});

const PAGES = [
  { id: 'p1', pageNum: 1, name: 'Level 1', fullImage: 'data:image/png;base64,xxx' },
  { id: 'p2', pageNum: 2, name: 'Level 2', fullImage: 'data:image/png;base64,yyy' },
];

test('each Space prints only its OWN measurements, even when Spaces share a blueprint page', () => {
  const a = room('r1', 'Unit 101', 'p1', [ring('m1'), path('m2')]);
  const b = room('r2', 'Unit 102', 'p1', [ring('m3')]);
  const spaces = printableSpaces([a, b], PAGES);

  assert.equal(spaces.length, 2);
  assert.deepEqual(spaces[0].measurements.map((m) => m.id), ['m1', 'm2']);
  assert.deepEqual(spaces[1].measurements.map((m) => m.id), ['m3']);
  // Same blueprint underneath — the isolation is structural, not geometric.
  assert.equal(spaces[0].page.id, 'p1');
  assert.equal(spaces[1].page.id, 'p1');
});

test('a Space with nothing measured gets no page; one with no blueprint page still does', () => {
  const empty = room('r1', 'Empty', 'p1', []);
  const orphan = room('r2', 'Orphan', 'missing-page', [ring('m1')]);
  const spaces = printableSpaces([empty, orphan], PAGES);

  assert.deepEqual(spaces.map((s) => s.room.id), ['r2']);
  assert.equal(spaces[0].page, null); // the page says so rather than dropping the Space
});

test('overlays and degenerate geometry are not printed as measurements', () => {
  const r = room('r1', 'Level 1', 'p1', [
    ring('keep'),
    path('keep-line'),
    ring('excl', { isExclusion: true, isRoomBoundary: false }),
    ring('tile', { isTileMarker: true, isRoomBoundary: false }),
    ring('paint', { isPaint: true, isRoomBoundary: false }),
    { id: 'degenerate', type: 'polygon', isRoomBoundary: true, points: [{ x: 1, y: 1 }] },
  ]);
  assert.deepEqual(spaceMeasurements(r).map((m) => m.id), ['keep', 'keep-line']);
});

test('printableSpaces tolerates an empty/absent project', () => {
  assert.deepEqual(printableSpaces(null, null), []);
  assert.deepEqual(printableSpaces([], PAGES), []);
});

// --- the shared style rulebook (canvas AND PDF read this) --------------------

test('a space boundary is stroked and shaded in its building element colour', () => {
  const s = measurementStyle(ring('m', { buildingElementName: 'Balcony', color: '#3b82f6' }));
  assert.equal(s.strokeColor, '#3b82f6');
  assert.equal(s.fillColor, '#3b82f633'); // 20% shade, unselected
  assert.equal(s.labelColor, '#3b82f6');
  assert.equal(s.strokeWidth, 2);
  assert.equal(s.isLine, false);
});

test('a wall run is drawn heavier and is never filled — it encloses nothing', () => {
  const s = measurementStyle(path('m', { buildingElementName: 'Exterior Wall', color: '#f97316' }));
  assert.equal(s.isLine, true);
  assert.equal(s.strokeWidth, 3);
  assert.equal(s.fillColor, undefined);
});

test('selection thickens the stroke and deepens the shade — nothing else changes', () => {
  const m = ring('m', { buildingElementName: 'Balcony', color: '#3b82f6' });
  const plain = measurementStyle(m);
  const picked = measurementStyle(m, { selected: true });
  assert.equal(picked.strokeWidth, 4);
  assert.equal(picked.fillColor, '#3b82f666');
  assert.equal(picked.strokeColor, plain.strokeColor);
  assert.equal(picked.labelColor, plain.labelColor);
});

test('overlay types keep their own fixed colours, not the element colour', () => {
  assert.equal(measurementStyle(ring('m', { isExclusion: true, color: '#3b82f6' })).strokeColor, '#ef4444');
  assert.equal(measurementStyle(ring('m', { isTileMarker: true })).strokeColor, '#10b981');
  assert.equal(measurementStyle(ring('m', { isProduct: true, productColor: '#8b5cf6' })).strokeColor, '#8b5cf6');
  const paint = measurementStyle(ring('m', { isPaint: true, paintColor: '#22c55e' }));
  assert.equal(paint.strokeColor, '#22c55e');
  assert.equal(paint.dashed, true);
});

test('the label is the name, else the element type, else nothing — never a hardcoded default', () => {
  assert.equal(measurementLabel({ name: 'Unit 104 Balcony', buildingElementName: 'Balcony' }), 'Unit 104 Balcony');
  assert.equal(measurementLabel({ roomName: 'Legacy name' }), 'Legacy name');
  assert.equal(measurementLabel({ buildingElementName: 'Balcony' }), 'Balcony');
  assert.equal(measurementLabel({}), '');
});

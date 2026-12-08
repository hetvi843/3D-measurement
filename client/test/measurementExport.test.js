// ASC 3D Takeoff — detailed/element-grouped export model tests (Priorities 3/5/6/7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  flattenMeasurements,
  buildDetailedExport,
  measurementDetail,
} from '../src/utils/measurementExport.js';
import { elementOf } from '../src/utils/measurementElement.js';

// A 10×10 square in image pixels; calibration mmPerPixel = 1000 → mpp = 1 m/px → area 100 m².
const square = (extra = {}) => ({
  id: extra.id || 'm1',
  type: 'polygon',
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ],
  isRoomBoundary: true,
  ...extra,
});

// Denormalized building-element fields, as the editor stamps them from the config.
const balcony = { buildingElementTypeId: 'balcony', buildingElementName: 'Balcony', buildingElementClassification: 'Space', color: '#3b82f6' };
const hallway = { buildingElementTypeId: 'hallway', buildingElementName: 'Hallway', buildingElementClassification: 'Space', color: '#f97316' };
const wallExt = { buildingElementTypeId: 'wall', buildingElementName: 'Wall', buildingElementClassification: 'Envelope', color: '#0ea5e9', buildingElementSubtypeId: 'ext', buildingElementSubtypeName: 'Exterior' };
const wallInt = { buildingElementTypeId: 'wall', buildingElementName: 'Wall', buildingElementClassification: 'Envelope', color: '#0ea5e9', buildingElementSubtypeId: 'int', buildingElementSubtypeName: 'Interior' };

const roomWith = (measurements) => ({
  id: 'r1',
  name: 'Level 1',
  calibration: { floor: { mmPerPixel: 1000 }, elevation: null },
  measurements: { floor: measurements, walls: [] },
});

test('measurementDetail computes area, perimeter, sides and bbox from geometry', () => {
  const d = measurementDetail(roomWith([]), square({ name: 'Unit 101 Balcony', ...balcony }), { mpp: 1 });
  assert.equal(d.name, 'Unit 101 Balcony');
  assert.equal(d.element.name, 'Balcony');
  assert.equal(d.elementType, 'Balcony');
  assert.equal(d.classification, 'Space');
  assert.equal(d.color, '#3b82f6');
  assert.equal(Math.round(d.area), 100);
  assert.equal(Math.round(d.perimeter), 40);
  assert.equal(d.objects.length, 4);
  assert.ok(d.objects.every((o) => Math.round(o.length) === 10));
  assert.equal(d.objects[0].name, 'Side 1');
  assert.equal(Math.round(d.width), 10);
  assert.equal(d.height, null);
  assert.equal(d.volume, null);
});

test('3D detail adds per-object height/area and a volume', () => {
  const d = measurementDetail(roomWith([]), square(balcony), { mpp: 1, is3D: true, defaultHeight: 3 });
  assert.equal(d.measurementType, 'volume');
  assert.equal(d.height, 3);
  assert.equal(Math.round(d.volume), 300);
  assert.ok(d.objects.every((o) => o.height === 3 && Math.round(o.area) === 30));
});

test('flattenMeasurements ignores non-boundary shapes (exclusions/tile/product/paint)', () => {
  const room = roomWith([
    square({ id: 'b1', ...balcony }),
    square({ id: 'x1', isExclusion: true }),
    square({ id: 't1', isTileMarker: true }),
    square({ id: 'p1', isProduct: true }),
    square({ id: 'pa1', isPaint: true }),
  ]);
  const details = flattenMeasurements([room]);
  assert.equal(details.length, 1);
  assert.equal(details[0].id, 'b1');
});

test('groupByElement keeps element types separate with subtotals and a grand total', () => {
  const room = roomWith([
    square({ id: 'b1', ...balcony }),
    square({ id: 'b2', ...balcony }),
    square({ id: 'h1', ...hallway }),
  ]);
  const { groups, grandTotal } = buildDetailedExport([room]);
  assert.equal(groups.length, 2);
  const b = groups.find((g) => g.elementId === 'balcony');
  const h = groups.find((g) => g.elementId === 'hallway');
  assert.equal(b.items.length, 2);
  assert.equal(Math.round(b.subtotal.area), 200);
  assert.equal(h.items.length, 1);
  assert.equal(Math.round(h.subtotal.area), 100);
  assert.notEqual(b.elementId, h.elementId); // never merged
  assert.equal(grandTotal.count, 3);
  assert.equal(Math.round(grandTotal.area), 300);
});

test('groupByElement sub-groups by subtype within a type, with subtotals at both levels', () => {
  const room = roomWith([
    square({ id: 'w1', ...wallExt }),
    square({ id: 'w2', ...wallExt }),
    square({ id: 'w3', ...wallInt }),
  ]);
  const { groups, grandTotal } = buildDetailedExport([room]);
  assert.equal(groups.length, 1); // all Wall
  const wall = groups[0];
  assert.equal(wall.elementName, 'Wall');
  assert.equal(Math.round(wall.subtotal.area), 300);
  // Two subtype subgroups: Exterior (2 items) + Interior (1 item), never merged.
  assert.equal(wall.subgroups.length, 2);
  const ext = wall.subgroups.find((s) => s.subtype === 'Exterior');
  const int = wall.subgroups.find((s) => s.subtype === 'Interior');
  assert.equal(ext.items.length, 2);
  assert.equal(Math.round(ext.subtotal.area), 200);
  assert.equal(int.items.length, 1);
  assert.equal(Math.round(int.subtotal.area), 100);
  assert.equal(grandTotal.count, 3);
});

test('uncalibrated space still yields a listed measurement (never dropped), area 0', () => {
  const room = {
    id: 'r2',
    name: 'Uncalibrated',
    calibration: { floor: null },
    measurements: { floor: [square({ id: 'u1', name: 'Deck', ...balcony })], walls: [] },
  };
  const details = flattenMeasurements([room]);
  assert.equal(details.length, 1);
  assert.equal(details[0].area, 0);
  assert.equal(details[0].calibrated, false);
  assert.equal(details[0].name, 'Deck');
});

test('backward compatibility — a legacy measurement (roomName only) loads as Unclassified', () => {
  const legacy = square({ id: 'legacy1', name: undefined, roomName: 'Old Balcony' });
  delete legacy.buildingElementName;
  const details = flattenMeasurements([roomWith([legacy])]);
  assert.equal(details.length, 1);
  assert.equal(details[0].name, 'Old Balcony'); // legacy roomName still used as the name
  assert.equal(details[0].element.name, 'Unclassified');
  assert.equal(Math.round(details[0].area), 100);
});

test('elementOf falls back to a legacy custom category name + stored colour', () => {
  const e = elementOf({ customCategory: 'Planter Box', color: '#123456' });
  assert.equal(e.name, 'Planter Box');
  assert.equal(e.color, '#123456');
});

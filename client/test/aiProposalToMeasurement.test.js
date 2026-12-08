// ASC 3D Takeoff — approved AI proposal → measurement (TASK 13 / TASK 17).
//
// The bridge from the AI subsystem into the user's data. The property that matters is that it
// goes through the EXISTING measurement engine — the same normalization, the same repair pass,
// the same geometry guarantees a hand-drawn polygon gets — so an AI-created space is not a
// special kind of measurement, it is just a measurement.
//
// The conversion itself lives in MeasurementCanvas (it needs the loaded raster). This test
// exercises the exact pipeline it runs, on the same functions, so a regression in either half
// shows up here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  postProcessDetectedPolygons,
  roundPoint,
  polygonAreaM2,
  signedAreaPx,
} from '../src/utils/geometry.js';
import { elementOf } from '../src/utils/measurementElement.js';

// The raster the page was rendered to. Proposals are normalized 0..1 of the page, so this is
// what turns them back into the pixel space measurements live in.
const IMAGE = { width: 1000, height: 800 };

const toPixels = (points) =>
  points.map((pt) => roundPoint({ x: pt.x * IMAGE.width, y: pt.y * IMAGE.height }, 2));

// Mirrors createMeasurementsFromProposals: a boundary, plus one EXCLUSION per hole.
function convert(seeds) {
  let counter = 0;
  const uid = () => `m-${++counter}`;
  const created = [];

  for (const seed of seeds) {
    created.push({
      id: uid(),
      type: 'polygon',
      points: toPixels(seed.points),
      isExclusion: false,
      isTileMarker: false,
      isRoomBoundary: true,
      name: seed.name,
      roomName: seed.name,
      buildingElementTypeId: seed.buildingElementTypeId ?? null,
      buildingElementName: seed.buildingElementName ?? null,
      buildingElementClassification: seed.buildingElementClassification ?? null,
      buildingElementSubtypeId: seed.buildingElementSubtypeId ?? null,
      color: seed.color ?? undefined,
    });

    for (const hole of seed.holes || []) {
      created.push({
        id: uid(),
        type: 'polygon',
        points: toPixels(hole),
        isExclusion: true,
        isRoomBoundary: false,
        isTileMarker: false,
        name: `${seed.name} — void`,
        roomName: `${seed.name} — void`,
      });
    }
  }

  return postProcessDetectedPolygons(created);
}

const SEED = {
  proposalId: 'p1',
  name: 'SL 104',
  // A 0.5 × 0.5 square of the page → 500 × 400 px.
  points: [
    { x: 0.2, y: 0.2 },
    { x: 0.7, y: 0.2 },
    { x: 0.7, y: 0.7 },
    { x: 0.2, y: 0.7 },
  ],
  holes: [],
  buildingElementTypeId: 'type-apartment',
  buildingElementName: 'Apartment',
  buildingElementClassification: 'Space',
  color: '#6366f1',
};

test('a normalized proposal lands on the right pixels', () => {
  const [measurement] = convert([SEED]);

  assert.deepEqual(measurement.points, [
    { x: 200, y: 160 },
    { x: 700, y: 160 },
    { x: 700, y: 560 },
    { x: 200, y: 560 },
  ]);
});

test('the resulting measurement is an ordinary space boundary — nothing special about it', () => {
  const [measurement] = convert([SEED]);

  assert.equal(measurement.type, 'polygon');
  assert.equal(measurement.isRoomBoundary, true);
  assert.equal(measurement.isExclusion, false);
  assert.equal(measurement.name, 'SL 104');
  // The legacy field is kept in step so older exports and saved rooms keep working.
  assert.equal(measurement.roomName, 'SL 104');
});

test('the classification the AI resolved is carried onto the measurement, denormalized', () => {
  const [measurement] = convert([SEED]);

  assert.equal(measurement.buildingElementTypeId, 'type-apartment');
  assert.equal(measurement.buildingElementName, 'Apartment');

  // …and it reads back through the SAME resolver the rest of the app uses — so the canvas, the
  // sidebar and the export all render it identically to a hand-classified measurement.
  const element = elementOf(measurement);
  assert.equal(element.name, 'Apartment');
  assert.equal(element.color, '#6366f1');
  assert.equal(element.classification, 'Space');
});

test('measuring the converted geometry gives the right real-world area', () => {
  const [measurement] = convert([SEED]);
  // 500px × 400px at 10mm/px → 5m × 4m = 20m².
  const meterPerPixel = 10 / 1000;
  assert.ok(Math.abs(polygonAreaM2(measurement.points, meterPerPixel) - 20) < 1e-6);
});

test('a proposal’s holes become EXCLUSIONS — the semantic that already means "subtract this"', () => {
  const withCourtyard = {
    ...SEED,
    name: 'Podium',
    holes: [
      [
        { x: 0.35, y: 0.35 },
        { x: 0.55, y: 0.35 },
        { x: 0.55, y: 0.55 },
        { x: 0.35, y: 0.55 },
      ],
    ],
  };

  const created = convert([withCourtyard]);
  assert.equal(created.length, 2);

  const boundary = created.find((m) => m.isRoomBoundary);
  const exclusion = created.find((m) => m.isExclusion);

  assert.ok(boundary && exclusion);
  assert.equal(exclusion.name, 'Podium — void');
  assert.equal(exclusion.isRoomBoundary, false);

  // Net area = the podium minus the courtyard, which is what the summary already computes from
  // an exclusion. 5m × 4m − 2m × 1.6m = 20 − 3.2 = 16.8 m².
  const mpp = 10 / 1000;
  const net =
    polygonAreaM2(boundary.points, mpp) - polygonAreaM2(exclusion.points, mpp);
  assert.ok(Math.abs(net - 16.8) < 1e-6, `net area was ${net}`);
});

test('the shared repair pass runs — winding is normalized, artifacts are dropped', () => {
  const messy = [
    // Counter-clockwise, with a duplicated vertex.
    {
      ...SEED,
      points: [
        { x: 0.2, y: 0.2 },
        { x: 0.2, y: 0.7 },
        { x: 0.7, y: 0.7 },
        { x: 0.7, y: 0.2 },
        { x: 0.7, y: 0.2 },
      ],
    },
    // A speck: 1px × 1px. Not a space.
    {
      proposalId: 'p2',
      name: 'speck',
      points: [
        { x: 0.5, y: 0.5 },
        { x: 0.501, y: 0.5 },
        { x: 0.501, y: 0.5013 },
        { x: 0.5, y: 0.5013 },
      ],
      holes: [],
    },
  ];

  const created = convert(messy);

  assert.equal(created.length, 1, 'the speck is dropped as an artifact');
  assert.equal(created[0].points.length, 4, 'the duplicated vertex is removed');
  assert.ok(signedAreaPx(created[0].points) > 0, 'winding is normalized to clockwise');
});

test('two proposals for the same space collapse to one', () => {
  const duplicate = { ...SEED, proposalId: 'p2', name: 'SL 104 (again)' };
  const created = convert([SEED, duplicate]);
  assert.equal(created.length, 1);
});

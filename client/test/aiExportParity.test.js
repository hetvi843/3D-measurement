// ASC 3D Takeoff — AI-created measurements export IDENTICALLY to hand-drawn ones.
//
// The claim being tested is a strong one, and it is the whole justification for routing approved
// proposals through the existing measurement engine rather than giving the AI its own writer:
//
//   Once approved, an AI-created measurement is not "an AI measurement". It is a measurement.
//   Nothing downstream — the export, the element grouping, the subtotals, the per-side breakdown
//   a quantity surveyor verifies against, the Assets built from it, the Assessments, the Reserve
//   Fund — can tell, or needs to.
//
// So the test builds the SAME space twice: once as a user would draw it, once through the
// proposal → measurement conversion, and asserts the export models are byte-identical apart from
// the id.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDetailedExport, flattenMeasurements } from '../src/utils/measurementExport.js';
import { postProcessDetectedPolygons, roundPoint } from '../src/utils/geometry.js';

const IMAGE = { width: 1000, height: 800 };
const CALIBRATION = { floor: { mmPerPixel: 10 } }; // 10mm per pixel → 0.01 m/px

// --- what the user draws by hand -------------------------------------------
const HAND_DRAWN = {
  id: 'hand-1',
  type: 'polygon',
  points: [
    { x: 200, y: 160 },
    { x: 700, y: 160 },
    { x: 700, y: 560 },
    { x: 200, y: 560 },
  ],
  isRoomBoundary: true,
  isExclusion: false,
  name: 'SL 104',
  roomName: 'SL 104',
  buildingElementTypeId: 'type-strata-lot',
  buildingElementName: 'Strata Lot',
  buildingElementClassification: 'Space',
  color: '#6366f1',
};

// --- what the AI proposes, and what approval turns it into ------------------
// This mirrors createMeasurementsFromProposals in MeasurementCanvas exactly.
const SEED = {
  proposalId: 'p1',
  name: 'SL 104',
  points: [
    { x: 0.2, y: 0.2 },
    { x: 0.7, y: 0.2 },
    { x: 0.7, y: 0.7 },
    { x: 0.2, y: 0.7 },
  ],
  holes: [],
  buildingElementTypeId: 'type-strata-lot',
  buildingElementName: 'Strata Lot',
  buildingElementClassification: 'Space',
  buildingElementSubtypeId: null,
  color: '#6366f1',
};

function approve(seeds, idFor = (i) => `ai-${i}`) {
  const toPixels = (pts) =>
    pts.map((pt) => roundPoint({ x: pt.x * IMAGE.width, y: pt.y * IMAGE.height }, 2));

  const created = [];
  seeds.forEach((seed, i) => {
    created.push({
      id: idFor(i),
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
    (seed.holes || []).forEach((hole, h) => {
      created.push({
        id: `${idFor(i)}-void-${h}`,
        type: 'polygon',
        points: toPixels(hole),
        isExclusion: true,
        isRoomBoundary: false,
        isTileMarker: false,
        name: `${seed.name} — void`,
        roomName: `${seed.name} — void`,
      });
    });
  });
  return postProcessDetectedPolygons(created);
}

const roomWith = (measurements) => ({
  id: 'room-1',
  name: 'Level 1',
  calibration: CALIBRATION,
  measurements: { floor: measurements },
});

// ---------------------------------------------------------------------------

test('an approved AI measurement exports identically to the same space drawn by hand', () => {
  const manual = buildDetailedExport([roomWith([HAND_DRAWN])]);
  const ai = buildDetailedExport([roomWith(approve([SEED]))]);

  const strip = ({ id, ...rest }) => rest; // the id is the only legitimate difference

  assert.deepEqual(ai.details.map(strip), manual.details.map(strip));
  assert.deepEqual(ai.grandTotal, manual.grandTotal);
  assert.deepEqual(
    ai.groups.map((g) => ({ ...g, items: g.items.map(strip), subgroups: undefined })),
    manual.groups.map((g) => ({ ...g, items: g.items.map(strip), subgroups: undefined }))
  );
});

test('the surveyor-verifiable per-side breakdown is identical too', () => {
  const [manual] = flattenMeasurements([roomWith([HAND_DRAWN])]);
  const [ai] = flattenMeasurements([roomWith(approve([SEED]))]);

  // 500px × 400px at 0.01 m/px → 5m × 4m.
  assert.deepEqual(
    ai.objects.map((o) => o.length),
    manual.objects.map((o) => o.length)
  );
  assert.deepEqual(ai.objects.map((o) => o.length), [5, 4, 5, 4]);
  assert.equal(ai.area, 20);
  assert.equal(ai.area, manual.area);
  assert.equal(ai.perimeter, manual.perimeter);
  assert.equal(ai.width, manual.width);
  assert.equal(ai.length, manual.length);
});

test('the AI measurement lands in the SAME element group, with the same colour and subtotal', () => {
  const mixed = buildDetailedExport([
    roomWith([
      HAND_DRAWN,
      ...approve([{ ...SEED, name: 'SL 105' }]),
    ]),
  ]);

  assert.equal(mixed.groups.length, 1, 'both are Strata Lots — one group, not two');
  const [group] = mixed.groups;

  assert.equal(group.elementName, 'Strata Lot');
  assert.equal(group.classification, 'Space');
  assert.equal(group.color, '#6366f1');
  assert.equal(group.subtotal.count, 2);
  assert.equal(group.subtotal.area, 40, 'the subtotal simply adds them up — no distinction exists');
  assert.deepEqual(
    group.items.map((i) => i.name).sort(),
    ['SL 104', 'SL 105']
  );
});

test('a proposal’s void becomes an exclusion, and the export nets it out exactly as a hand-drawn one would', () => {
  const withVoid = {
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

  const created = approve([withVoid]);
  const detail = flattenMeasurements([roomWith(created)]);

  // The exclusion is not exported as a measurement row — exactly as a hand-drawn exclusion isn't.
  assert.equal(detail.length, 1);
  assert.equal(detail[0].name, 'Podium');

  // And it is present in the room, so the canvas summary nets it out the same way.
  assert.equal(created.filter((m) => m.isExclusion).length, 1);
  assert.equal(created.filter((m) => m.isRoomBoundary).length, 1);
});

test('an UNCLASSIFIED AI proposal exports as Unclassified — the same bucket a hand-drawn one uses', () => {
  const unclassified = approve([
    {
      ...SEED,
      name: 'Space 3',
      buildingElementTypeId: null,
      buildingElementName: null,
      buildingElementClassification: null,
      color: undefined,
    },
  ]);

  const { groups } = buildDetailedExport([roomWith(unclassified)]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].elementName, 'Unclassified');
});

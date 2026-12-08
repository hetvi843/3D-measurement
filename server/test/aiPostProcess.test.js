// ASC 3D Takeoff — proposal post-processing (TASK 1) + measurement-type profiles (TASK 2).
//
// These tests exist because the client's complaint was specific and testable: overlapping
// detections, duplicate overlays, wrong boundaries, poor tracing. Each of those is one assertion
// below, written against the geometry that actually produces it.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MEASUREMENT_PROFILES,
  compactness,
  containedFraction,
  groupOf,
  polygonIou,
  postProcessProposals,
  profileFor,
  refinePolygon,
} from '../src/ai/geometry/postProcess.js';

const rect = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

const space = (points, extra = {}) => ({
  label: 'Room',
  points,
  confidence: 0.7,
  source: 'geometry',
  ...extra,
});

// --- overlap measurement -----------------------------------------------------

test('polygonIou: identical rings score 1', () => {
  assert.ok(polygonIou(rect(0.1, 0.1, 0.2, 0.2), rect(0.1, 0.1, 0.2, 0.2)) > 0.97);
});

test('polygonIou: disjoint rings score 0', () => {
  assert.equal(polygonIou(rect(0, 0, 0.1, 0.1), rect(0.5, 0.5, 0.1, 0.1)), 0);
});

test('polygonIou beats bounding-box IoU on an L-shape — the duplicate-suppression bug', () => {
  // An L-shaped balcony and the square room tucked into its notch. Their BOUNDING BOXES are
  // identical, so the old bounds-IoU test scored them 1.0 and deleted one of two real spaces.
  const ell = [
    { x: 0.1, y: 0.1 },
    { x: 0.5, y: 0.1 },
    { x: 0.5, y: 0.2 },
    { x: 0.2, y: 0.2 },
    { x: 0.2, y: 0.5 },
    { x: 0.1, y: 0.5 },
  ];
  const notch = rect(0.25, 0.25, 0.24, 0.24); // sits in the L's empty corner

  const iou = polygonIou(ell, notch);
  assert.ok(iou < 0.1, `polygons barely overlap, got ${iou}`);

  // And the pass keeps both, which is the behaviour that actually matters.
  const { spaces } = postProcessProposals([space(ell, { label: 'Balcony' }), space(notch, { label: 'Bed 1' })]);
  assert.equal(spaces.length, 2);
});

test('containedFraction: a ring inside another reports ~1', () => {
  assert.ok(containedFraction(rect(0.2, 0.2, 0.1, 0.1), rect(0.1, 0.1, 0.4, 0.4)) > 0.95);
});

// --- artifact rejection ------------------------------------------------------

test('compactness separates a room from a wall cavity', () => {
  const room = rect(0.1, 0.1, 0.2, 0.2); // square
  const cavity = rect(0.1, 0.1, 0.3, 0.004); // a 75:1 sliver
  assert.ok(compactness(room) > 0.7);
  assert.ok(compactness(cavity) < 0.06);
});

test('a sliver is dropped as an artifact, a room is not', () => {
  const { spaces, stats } = postProcessProposals([
    space(rect(0.1, 0.1, 0.2, 0.2), { label: 'Kitchen' }),
    space(rect(0.5, 0.1, 0.4, 0.004), { label: '' }), // wall cavity
  ]);
  assert.equal(spaces.length, 1);
  assert.equal(spaces[0].label, 'Kitchen');
  assert.equal(stats.sliver, 1);
});

test('a proposal below the area floor is dropped', () => {
  const { spaces, stats } = postProcessProposals([space(rect(0.5, 0.5, 0.005, 0.005))]);
  assert.equal(spaces.length, 0);
  assert.equal(stats.tooSmall, 1);
});

test('a degenerate ring is dropped rather than crashing the run', () => {
  const { stats } = postProcessProposals([
    space([{ x: 0.1, y: 0.1 }, { x: 0.1, y: 0.1 }]),
    space([{ x: 0.2, y: Number.NaN }, { x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 }]),
  ]);
  assert.equal(stats.degenerate, 2);
});

// --- polygon repair ----------------------------------------------------------

test('refinePolygon collapses the collinear runs a traced wall produces', () => {
  // A square whose top edge was traced as 20 points — exactly what CAD line work yields, and
  // exactly what made the proposals unusable to edit.
  const dense = [
    ...Array.from({ length: 20 }, (_, i) => ({ x: 0.1 + (i / 19) * 0.3, y: 0.1 })),
    { x: 0.4, y: 0.4 },
    { x: 0.1, y: 0.4 },
  ];
  const refined = refinePolygon(dense);
  assert.ok(refined.length <= 5, `expected a handful of corners, got ${refined.length}`);
  // …without moving the boundary: the area is preserved.
  const area = Math.abs(
    refined.reduce((sum, p, i) => {
      const q = refined[(i + 1) % refined.length];
      return sum + (p.x * q.y - q.x * p.y);
    }, 0) / 2
  );
  assert.ok(Math.abs(area - 0.09) < 0.005, `area drifted: ${area}`);
});

test('refinePolygon leaves an open path open', () => {
  const path = refinePolygon([{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }], { closed: false });
  assert.equal(path.length, 2);
});

// --- duplicates and overlaps -------------------------------------------------

test('the same space seen twice is suppressed, and the better-evidenced one survives', () => {
  const points = rect(0.1, 0.1, 0.3, 0.3);
  const { spaces, stats } = postProcessProposals([
    space(points, { label: '', source: 'model:openai', confidence: 0.6 }),
    space(points, { label: 'Living', source: 'geometry', confidence: 0.8 }),
  ]);

  assert.equal(spaces.length, 1);
  assert.equal(stats.duplicates, 1);
  assert.equal(spaces[0].source, 'geometry', 'traced geometry outranks a model polygon');
  assert.equal(spaces[0].label, 'Living');
  // Two independent sources agreeing IS evidence, so the survivor is nudged up and marked.
  assert.equal(spaces[0].corroborated, true);
  assert.ok(spaces[0].confidence > 0.8);
});

test('a duplicate contributes its label when the survivor has none', () => {
  const points = rect(0.2, 0.2, 0.3, 0.3);
  const { spaces } = postProcessProposals([
    space(points, { label: '', source: 'geometry' }),
    space(points, { label: 'Garage', source: 'model:claude' }),
  ]);
  assert.equal(spaces.length, 1);
  assert.equal(spaces[0].label, 'Garage');
});

test('a partial overlap keeps BOTH and flags them — deleting a real space is the worse failure', () => {
  const { spaces, stats } = postProcessProposals([
    space(rect(0.1, 0.1, 0.3, 0.3), { label: 'Lounge', confidence: 0.8 }),
    space(rect(0.25, 0.25, 0.3, 0.3), { label: 'Deck', confidence: 0.8 }),
  ]);

  assert.equal(spaces.length, 2, 'both are kept');
  assert.equal(stats.overlaps, 1);
  const flagged = spaces.find((s) => s.overlaps?.length);
  assert.ok(flagged, 'one of them is flagged');
  assert.ok(flagged.confidence < 0.8, 'and down-ranked for review');
  assert.match(flagged.reasoning, /overlaps/i);
});

test('a nested space is not mistaken for a duplicate of the plate it sits in', () => {
  // The floor plate and a room inside it are both real. Containment alone must not suppress —
  // only containment WITH similar size, which is the "same space seen twice" case.
  const { spaces } = postProcessProposals([
    space(rect(0.05, 0.05, 0.9, 0.9), { label: 'Floor plate' }),
    space(rect(0.2, 0.2, 0.15, 0.15), { label: 'Bathroom' }),
  ]);
  assert.equal(spaces.length, 2);
});

// --- measurement-type profiles (TASK 2) --------------------------------------

test('profileFor falls back to Area for an unknown or missing mode', () => {
  assert.equal(profileFor(undefined).key, 'area');
  assert.equal(profileFor('nonsense').key, 'area');
  assert.equal(profileFor('ROOFING').key, 'roofing');
});

test('Length keeps a two-point run that Area can only see as a degenerate ring', () => {
  const run = [
    { x: 0.1, y: 0.1 },
    { x: 0.6, y: 0.1 },
  ];

  const asArea = postProcessProposals([space(run)], { profile: MEASUREMENT_PROFILES.area });
  assert.equal(asArea.spaces.length, 0, 'two points enclose nothing');
  assert.equal(asArea.stats.degenerate, 1);

  const asLength = postProcessProposals([space(run)], { profile: MEASUREMENT_PROFILES.length });
  assert.equal(asLength.spaces.length, 1);
  assert.equal(asLength.spaces[0].closed, false, 'Length yields an OPEN path');
  assert.equal(asLength.spaces[0].area, 0, 'an open path encloses no area');
});

test('Length keeps a thin wall run that the Area shape gate rejects', () => {
  const run = rect(0.1, 0.1, 0.7, 0.008); // a traced wall, 87:1
  assert.equal(postProcessProposals([space(run)], { profile: MEASUREMENT_PROFILES.area }).stats.sliver, 1);
  assert.equal(postProcessProposals([space(run)], { profile: MEASUREMENT_PROFILES.length }).spaces.length, 1);
});

test('Roofing tolerates a long roof plane that the Area shape gate would drop', () => {
  const plane = rect(0.1, 0.1, 0.7, 0.02); // ~35:1 — a long, real roof plane
  assert.equal(postProcessProposals([space(plane)], { profile: MEASUREMENT_PROFILES.area }).spaces.length, 0);
  assert.equal(postProcessProposals([space(plane)], { profile: MEASUREMENT_PROFILES.roofing }).spaces.length, 1);
});

test('every profile carries the prompt target that makes the pipeline measurement-aware', () => {
  for (const [key, profile] of Object.entries(MEASUREMENT_PROFILES)) {
    assert.equal(profile.key, key);
    assert.ok(profile.target.length > 40, `${key} needs a real prompt target`);
    assert.equal(typeof profile.closed, 'boolean');
  }
});

// --- logical grouping (TASK 5) -----------------------------------------------

test('grouping uses the shared ontology first, never a second taxonomy', () => {
  assert.deepEqual(
    groupOf({ buildingCategoryId: 'c1', buildingCategoryName: 'External Works', buildingElementName: 'Driveway' }),
    { key: 'cat:c1', label: 'External Works' }
  );
  assert.deepEqual(groupOf({ buildingElementTypeId: 't1', buildingElementName: 'Balcony' }), {
    key: 'type:t1',
    label: 'Balcony',
  });
});

test('a model-reported group is used only when the ontology could not classify', () => {
  assert.equal(groupOf({ detectedGroup: 'Car park' }).label, 'Car park');
  // …and never overrides a real classification.
  assert.equal(
    groupOf({ buildingCategoryId: 'c1', buildingCategoryName: 'Structure', detectedGroup: 'Car park' }).label,
    'Structure'
  );
  assert.equal(groupOf({}).label, 'Unclassified');
});

// --- determinism -------------------------------------------------------------

test('the pass is deterministic — a re-run is byte-identical', () => {
  const input = [
    space(rect(0.1, 0.1, 0.2, 0.2), { label: 'A' }),
    space(rect(0.4, 0.4, 0.25, 0.25), { label: 'B', source: 'model:gemini' }),
    space(rect(0.42, 0.42, 0.25, 0.25), { label: 'B2', source: 'label-cell' }),
  ];
  const a = postProcessProposals(input.map((s) => ({ ...s })));
  const b = postProcessProposals(input.map((s) => ({ ...s })));
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
});

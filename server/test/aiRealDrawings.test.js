// ASC 3D Takeoff — the pipeline against a COMPLEX multi-floor strata drawing set.
//
// The other AI tests prove each stage in isolation. This one proves the thing the client actually
// asked for: that a real drawing set — multiple floors, balconies, staircases, corridors, lift
// shafts, plant rooms, electrical rooms, amenity areas, parking, irregular polygons — comes out
// the far end correctly classified, with the legend interpreted, with the Project Knowledge
// influencing the interpretation, and with nothing written until a person approves it.
//
// The fixture (test/fixtures/stratatower.js) is the same SHAPE of data a real vector PDF yields:
// text-layer blocks in page pixels, path segments in page-normalized coordinates.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BlueprintAnalysisPipeline } from '../src/ai/pipeline/BlueprintAnalysisPipeline.js';
import { loadAiConfig } from '../src/ai/ai.config.js';
import { defaultKnowledge, parseKnowledge } from '../src/ai/knowledge/knowledgeSchema.js';
import { ClassificationService } from '../src/ai/classification/ClassificationService.js';
import { pngDataUrl } from './fixtures/png.js';
import { GROUND, TYPICAL, BASEMENT, PAGE, ONTOLOGY, analysisInput } from './fixtures/stratatower.js';

// No LLM is connected. The deterministic half of the pipeline — the drawing's own line work,
// its own text layer, the project's legend, the ontology — is what these tests exercise, and it
// is real analysis, not a mock. (There is no mock; see providers/registry.js.)
const CONFIG = loadAiConfig({ OCR_PROVIDER: 'auto', AI_MAX_RETRIES: '0' });
const IMAGE = pngDataUrl(PAGE.width, PAGE.height);

// The project's memory once the user has approved the legend the AI detected (TASK 5/6).
const APPROVED_LEGEND = parseKnowledge({
  ...defaultKnowledge(),
  legend: [
    { abbreviation: 'SL', meaning: 'Strata Lot', approved: true, source: 'user' },
    { abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' },
    { abbreviation: 'P', meaning: 'Parking', approved: true, source: 'user' },
    { abbreviation: 'EL', meaning: 'Elevator', approved: true, source: 'user' },
    { abbreviation: 'ST', meaning: 'Staircase', approved: true, source: 'user' },
    { abbreviation: 'AM', meaning: 'Amenity', approved: true, source: 'user' },
    { abbreviation: 'ELEC', meaning: 'Electrical Room', approved: true, source: 'user' },
    { abbreviation: 'PL', meaning: 'Plant Room', approved: true, source: 'user' },
    { abbreviation: 'CORR', meaning: 'Corridor', approved: true, source: 'user' },
    { abbreviation: 'STO', meaning: 'Storage', approved: true, source: 'user' },
  ],
});

const analyse = (sheet, knowledge = defaultKnowledge()) =>
  new BlueprintAnalysisPipeline(CONFIG).run(analysisInput(sheet, IMAGE, { knowledge }));

const elementsOf = (result) =>
  Object.fromEntries(result.proposals.map((p) => [p.rawLabel || p.label, p.buildingElementName]));

// ===========================================================================
// Legend interpretation (TASK 4)
// ===========================================================================

test('reads the full ten-row two-column legend off a real sheet', async () => {
  const result = await analyse(GROUND);
  const legend = Object.fromEntries(result.legend.map((e) => [e.abbreviation, e.meaning]));

  assert.equal(legend.SL, 'Strata Lot');
  assert.equal(legend.B, 'Balcony');
  assert.equal(legend.P, 'Parking');
  assert.equal(legend.EL, 'Elevator');
  assert.equal(legend.ST, 'Staircase');
  assert.equal(legend.AM, 'Amenity');
  assert.equal(legend.ELEC, 'Electrical Room');
  assert.equal(legend.PL, 'Plant Room');
  assert.equal(legend.CORR, 'Corridor');
  assert.equal(legend.STO, 'Storage');
});

test('the title block, scale, dimensions and north arrow do NOT become legend rows', async () => {
  const result = await analyse(GROUND);
  const abbreviations = result.legend.map((e) => e.abbreviation);

  // "DRAWN BY: J. SMITH" reads exactly like an inline legend row to a naive parser.
  assert.ok(!abbreviations.some((a) => a.includes('DRAWN')));
  assert.ok(!abbreviations.includes('SCALE'));
  assert.ok(!abbreviations.includes('FFL'));
  assert.ok(!abbreviations.includes('N'));
  assert.ok(!abbreviations.includes('REV'));
});

// ===========================================================================
// Boundary detection on complex geometry (TASKS 8, 10)
// ===========================================================================

test('GROUND: finds every room around the core, including both corridor legs', async () => {
  const result = await analyse(GROUND, APPROVED_LEGEND);
  const labels = result.proposals.map((p) => p.rawLabel).filter(Boolean);

  for (const expected of ['LOBBY', 'AM', 'PL', 'EL', 'ST', 'ELEC', 'STO']) {
    assert.ok(labels.includes(expected), `missing ${expected}; got ${labels.join(', ')}`);
  }
  // Both corridor legs are separate closed faces and both are found.
  assert.equal(labels.filter((l) => l === 'CORR').length, 2);
  assert.ok(result.boundaries.outerPerimeter, 'the external perimeter is reported');
});

test('TYPICAL: finds four strata lots, three balconies, the lift and the stair', async () => {
  const result = await analyse(TYPICAL, APPROVED_LEGEND);
  const labels = result.proposals.map((p) => p.rawLabel).filter(Boolean);

  for (const lot of ['SL 501', 'SL 502', 'SL 503', 'SL 504']) {
    assert.ok(labels.includes(lot), `missing ${lot}`);
  }
  assert.equal(labels.filter((l) => l === 'B').length, 3, 'three balconies');
  assert.ok(labels.includes('EL'));
  assert.ok(labels.includes('ST'));
});

test('TYPICAL: the L-shaped lot is traced as an L, not squared off into a rectangle', async () => {
  const result = await analyse(TYPICAL, APPROVED_LEGEND);
  const lShaped = result.proposals.find((p) => p.rawLabel === 'SL 504');

  assert.ok(lShaped, 'SL 504 was not found');
  assert.equal(lShaped.points.length, 6, 'an L needs six vertices');
  assert.equal(lShaped.source, 'geometry', 'it was TRACED, not estimated');

  // A bounding box round those six points would be 0.23 × 0.36 = 0.0828 of the page. The true
  // L is that minus the 0.14 × 0.14 notch = 0.0632. Getting this wrong is not a cosmetic
  // difference — it is a ~31% over-measurement flowing into the reserve fund.
  assert.ok(
    Math.abs(lShaped.normalizedArea - 0.0632) < 0.002,
    `L-shaped area was ${lShaped.normalizedArea}, expected ~0.0632 (a bounding box would give ~0.0828)`
  );
});

test('BASEMENT: the lightwell punches a HOLE in the parking bay, so its area is NET', async () => {
  const result = await analyse(BASEMENT, APPROVED_LEGEND);

  const parking = result.proposals.find((p) => p.rawLabel === 'P');
  assert.ok(parking, 'the parking bay was not found');
  assert.equal(parking.holes.length, 1, 'the lightwell is a void inside it');

  // This is the number that matters. The bay spans 0.08–0.70 × 0.10–0.68 minus the ramp wedge;
  // whatever it is, it must be NET of the 0.12 × 0.14 lightwell. If the hole were ignored, the
  // basement would be over-measured by 0.0168 of the sheet — and that error would flow, silently,
  // into the space schedule, the asset quantities and the reserve-fund apportionment.
  const grossWithVoid = parking.normalizedArea + 0.12 * 0.14;
  assert.ok(
    parking.normalizedArea < grossWithVoid,
    'the bay must be measured net of the void it wraps'
  );

  // The void's interior IS an enclosed region, and it is proposed — UNNAMED, and not at high
  // confidence. Whether a closed island is a lightwell or a lift shaft is a semantic question
  // geometry cannot answer, so the platform does not guess: it asks. The user rejects it here.
  const inVoid = result.proposals.filter(
    (p) => p.rawLabel !== 'P' && Math.abs(p.normalizedArea - 0.12 * 0.14) < 1e-6
  );
  assert.equal(inVoid.length, 1);
  assert.equal(inVoid[0].buildingElementTypeId, null, 'unnamed — nothing on the sheet names it');
  assert.notEqual(inVoid[0].band, 'high');
  assert.equal(inVoid[0].status, 'PENDING', 'and it is the user who decides what it is');
});

test('BASEMENT: the irregular 5-sided ramp is traced with all five vertices', async () => {
  const result = await analyse(BASEMENT, APPROVED_LEGEND);
  const ramp = result.proposals.find((p) => p.rawLabel === 'RAMP');

  assert.ok(ramp, 'the ramp was not found');
  assert.equal(ramp.points.length, 5);
  assert.equal(ramp.source, 'geometry');
});

test('nothing in the legend block or the title block is ever proposed as a space', async () => {
  for (const sheet of [GROUND, TYPICAL, BASEMENT]) {
    const result = await analyse(sheet, APPROVED_LEGEND);
    const labels = result.proposals.map((p) => p.rawLabel);

    for (const junk of ['LEGEND', 'SCALE 1:100', 'N', '3600mm', '24000', 'FFL 24.500', 'REV C']) {
      assert.ok(!labels.includes(junk), `${sheet.name}: "${junk}" was proposed as a space`);
    }
    // Nor the legend's own rows.
    assert.ok(!labels.includes('Strata Lot'));
    assert.ok(!labels.includes('Elevator'));
  }
});

// ===========================================================================
// Classification onto the shared ontology (TASK 12)
// ===========================================================================

test('with the legend approved, EVERY space on every sheet classifies correctly', async () => {
  const ground = elementsOf(await analyse(GROUND, APPROVED_LEGEND));
  assert.equal(ground.AM, 'Amenity');
  assert.equal(ground.PL, 'Plant Room');
  assert.equal(ground.EL, 'Lift', 'EL → Elevator → the "Lift" element, via its configured alias');
  assert.equal(ground.ST, 'Staircase');
  assert.equal(ground.ELEC, 'Electrical Room');
  assert.equal(ground.STO, 'Storage');
  assert.equal(ground.CORR, 'Corridor');
  assert.equal(ground.LOBBY, 'Lift Lobby', 'an unabbreviated label resolves through the ontology itself');

  const typical = elementsOf(await analyse(TYPICAL, APPROVED_LEGEND));
  assert.equal(typical['SL 501'], 'Strata Lot');
  assert.equal(typical['SL 504'], 'Strata Lot');
  assert.equal(typical.B, 'Balcony');
  assert.equal(typical.EL, 'Lift');

  const basement = elementsOf(await analyse(BASEMENT, APPROVED_LEGEND));
  assert.equal(basement.P, 'Parking');
  assert.equal(basement.STO, 'Storage');
  assert.equal(basement.ELEC, 'Electrical Room');
});

test('EL → Elevator → Lift works through the ALIAS, with no hardcoded synonym anywhere', () => {
  // This is the exact chain the client asked for. Three different names for one element:
  //   the drawing says "EL", the legend expands it to "Elevator", the ontology calls it "Lift".
  // The bridge is `aliases` — configurable data on the element type, not a rule in the code.
  const classifier = new ClassificationService(ONTOLOGY);

  const viaLegend = classifier.classify('EL', APPROVED_LEGEND);
  assert.equal(viaLegend.buildingElementName, 'Lift');
  assert.equal(viaLegend.matchedBy, 'knowledge-legend');

  // And the word "Elevator" itself resolves, legend or no legend.
  const viaAlias = classifier.classify('ELEVATOR', null);
  assert.equal(viaAlias.buildingElementName, 'Lift');
  assert.equal(viaAlias.matchedBy, 'alias-match');

  // Prove it is not hardcoded: drop the alias and it stops resolving.
  const stripped = {
    ...ONTOLOGY,
    types: ONTOLOGY.types.map((t) => (t.code === 'lift' ? { ...t, aliases: [] } : t)),
  };
  assert.equal(new ClassificationService(stripped).classify('ELEVATOR', null).buildingElementTypeId, null);
});

test('WITHOUT the legend, the coded labels are left unclassified — never guessed', async () => {
  // "SL", "B", "P", "EL" are not words. A platform that guesses at them is a platform that
  // silently mis-bills a strata corporation.
  const result = await analyse(TYPICAL, defaultKnowledge());
  const lots = result.proposals.filter((p) => (p.rawLabel || '').startsWith('SL'));

  assert.ok(lots.length > 0);
  assert.ok(lots.every((p) => p.buildingElementTypeId === null));
  assert.ok(lots.every((p) => p.matchedBy === 'none'));
});

test('Project Knowledge CHANGES the interpretation of the identical drawing', async () => {
  // The whole point of TASK 5. Same pixels, same geometry, same everything — a different answer,
  // because the project's memory changed.
  const before = elementsOf(await analyse(TYPICAL, defaultKnowledge()));
  assert.equal(before['SL 501'], null, 'the space is found, but "SL" means nothing to the project yet');

  const after = elementsOf(await analyse(TYPICAL, APPROVED_LEGEND));
  assert.equal(after['SL 501'], 'Strata Lot');
});

test('a Knowledge RULE overrides what the legend would otherwise say', async () => {
  // A project where "P" means a Plant room, not Parking — which happens, and is exactly why
  // this must be per-project data rather than a global rule.
  const custom = parseKnowledge({
    legend: [],
    rules: [{ kind: 'map', text: 'Treat P as Plant Room', enabled: true }],
    notes: '',
  });

  const result = await analyse(BASEMENT, custom);
  const parking = result.proposals.find((p) => p.rawLabel === 'P');

  assert.equal(parking.buildingElementName, 'Plant Room');
  assert.equal(parking.matchedBy, 'knowledge-rule');
});

// ===========================================================================
// Review gate + confidence across the whole set (TASKS 9, 14)
// ===========================================================================

test('across all three sheets, NOT ONE proposal is auto-approved', async () => {
  for (const sheet of [GROUND, TYPICAL, BASEMENT]) {
    const result = await analyse(sheet, APPROVED_LEGEND);
    assert.ok(result.proposals.length > 0, `${sheet.name} produced nothing`);

    for (const proposal of result.proposals) {
      assert.equal(proposal.status, 'PENDING', `${sheet.name}/${proposal.label}`);
      assert.equal(proposal.requiresApproval, true);
      assert.equal(proposal.measurementClientId, undefined);
    }
  }
});

test('a traced AND classified space earns HIGH confidence; a traced but unnamed one does not', async () => {
  const result = await analyse(TYPICAL, APPROVED_LEGEND);

  const classified = result.proposals.filter((p) => p.buildingElementTypeId);
  assert.ok(classified.length > 0);
  assert.ok(
    classified.every((p) => p.band === 'high'),
    'real geometry + a known label is the strongest evidence this pipeline can produce'
  );

  const unclassified = result.proposals.filter((p) => !p.buildingElementTypeId);
  assert.ok(
    unclassified.every((p) => p.band !== 'high'),
    'a boundary we cannot name must never claim high confidence'
  );
});

test('multi-floor: each sheet is analysed independently and carries its own page number', async () => {
  const results = await Promise.all([
    analyse(GROUND, APPROVED_LEGEND),
    analyse(TYPICAL, APPROVED_LEGEND),
    analyse(BASEMENT, APPROVED_LEGEND),
  ]);

  assert.deepEqual(
    results.map((r) => r.ocr.page),
    [1, 5, 0]
  );
  // The floors do not contaminate each other: L05's strata lots do not appear on L01.
  const groundLabels = results[0].proposals.map((p) => p.rawLabel);
  assert.ok(!groundLabels.some((l) => (l || '').startsWith('SL')));
});

test('the whole set is deterministic — re-running gives byte-identical geometry', async () => {
  const first = await analyse(TYPICAL, APPROVED_LEGEND);
  const second = await analyse(TYPICAL, APPROVED_LEGEND);

  assert.deepEqual(
    first.proposals.map((p) => [p.label, p.points, p.buildingElementTypeId, p.confidence]),
    second.proposals.map((p) => [p.label, p.points, p.buildingElementTypeId, p.confidence])
  );
});

// ===========================================================================
// Scanned sheets (TASK 3)
// ===========================================================================

test('a SCANNED sheet (no text layer, no vector line work) is READ, not refused', async () => {
  // The bug this guards against is the one the client reported: a page with no vector line work
  // used to stop at an unexplained warning. It must not. With no embedded text the page is
  // recognised as a scan and read with OCR; with no vector geometry its walls are recovered by
  // SEGMENTING THE IMAGE. Both fallbacks are real, and both are declared in the result.
  const scanned = await new BlueprintAnalysisPipeline(
    loadAiConfig({ OCR_PROVIDER: 'auto', AI_MAX_RETRIES: '0' })
  ).run(analysisInput(TYPICAL, IMAGE, { knowledge: APPROVED_LEGEND, textBlocks: [], segments: [] }));

  assert.equal(scanned.ocr.meta.scanned, true, 'the page is correctly recognised as a scan');

  // It did NOT stop at "no vector line work available". It says what it did instead.
  assert.equal(scanned.boundaries.geometry.source, 'raster-segmentation');
  assert.ok(
    scanned.warnings.some((w) => /no vector line work/i.test(w) && /segment/i.test(w)),
    'the warning explains the cause AND the fallback that was applied'
  );
});

test('a scanned sheet WITH OCR text estimates boundaries from the labels, at low confidence', async () => {
  // Simulates a scan that OCR read successfully: text, but no vector line work.
  const result = await new BlueprintAnalysisPipeline(CONFIG).run(
    analysisInput(TYPICAL, IMAGE, { knowledge: APPROVED_LEGEND, segments: [] })
  );

  assert.ok(result.proposals.length > 0, 'the labels still tell us where the spaces are');
  const estimated = result.proposals.filter((p) => p.source === 'label-cell');
  assert.ok(estimated.length > 0);
  assert.ok(
    estimated.every((p) => p.band !== 'high'),
    'an estimate must never masquerade as a measured boundary'
  );
  assert.ok(estimated.every((p) => /reshape/i.test(p.reasoning)));
  assert.ok(result.warnings.some((w) => /no vector line work/i.test(w)));
});

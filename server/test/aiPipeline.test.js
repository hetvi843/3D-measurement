// ASC 3D Takeoff — the blueprint analysis pipeline, end to end (TASK 17).
//
// This is the test that has to pass for the whole feature to be true:
//
//   Upload Blueprint → OCR → Legend Detection → Project Knowledge → AI Understanding
//   → Boundary Proposal → Space Classification → (awaiting review)
//
// run with NO API KEY, on a synthetic drawing whose right answers are known — and producing
// proposals that are classified onto the real building ontology, banded by confidence, and all
// still PENDING, because the AI does not get to write measurements.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'zlib';
import { BlueprintAnalysisPipeline } from '../src/ai/pipeline/BlueprintAnalysisPipeline.js';
import { loadAiConfig } from '../src/ai/ai.config.js';
import { defaultKnowledge, parseKnowledge } from '../src/ai/knowledge/knowledgeSchema.js';

// --- a real PNG, built here so the image stage does real work ----------------
// (prepareImage parses the actual PNG header for its dimensions, so a fake string will not do.)
function pngDataUrl(width, height) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const raw = Buffer.alloc((width + 1) * height); // filter byte + row, all zeros
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc;
}

const PAGE = { width: 1000, height: 800 };
const IMAGE = pngDataUrl(PAGE.width, PAGE.height);

// --- the tenant's configured building ontology (the REAL shape, as seeded) ---
const ONTOLOGY = {
  categories: [
    { id: 'cat-space', name: 'Space', code: 'space', color: '#3b82f6' },
    { id: 'cat-services', name: 'Services', code: 'services', color: '#f43f5e' },
  ],
  types: [
    { id: 'type-apartment', name: 'Apartment', code: 'apartment', color: '#6366f1', buildingCategoryId: 'cat-space', parentClassification: 'Space' },
    { id: 'type-balcony', name: 'Balcony', code: 'balcony', color: '#0ea5e9', buildingCategoryId: 'cat-space', parentClassification: 'Space' },
    { id: 'type-parking', name: 'Parking', code: 'parking', color: '#64748b', buildingCategoryId: 'cat-space', parentClassification: 'Space' },
    { id: 'type-common', name: 'Common Area', code: 'common-area', color: '#14b8a6', buildingCategoryId: 'cat-space', parentClassification: 'Space' },
    { id: 'type-plant', name: 'Plant Room', code: 'plant-room', color: '#f43f5e', buildingCategoryId: 'cat-services', parentClassification: 'Services' },
  ],
  subtypes: [],
};

// --- a synthetic floor plan: four rooms in a 2×2 grid, plus a legend block ----
//
//   ┌──────┬──────┐        legend (bottom-right, outside the plan)
//   │  SL  │  B   │            SL   Strata Lot
//   ├──────┼──────┤            B    Balcony
//   │  P   │ AM   │            P    Parking
//   └──────┴──────┘            AM   Amenity
const seg = (x1, y1, x2, y2) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });

const SEGMENTS = [
  seg(0.05, 0.05, 0.55, 0.05), // outer top
  seg(0.55, 0.05, 0.55, 0.75), // outer right
  seg(0.55, 0.75, 0.05, 0.75), // outer bottom
  seg(0.05, 0.75, 0.05, 0.05), // outer left
  seg(0.30, 0.05, 0.30, 0.75), // vertical divider
  seg(0.05, 0.40, 0.55, 0.40), // horizontal divider
];

// The page's text, exactly as a PDF text layer delivers it: page PIXEL coordinates.
const px = (x, y, text, w = 40, h = 14) => ({ text, x: x * PAGE.width, y: y * PAGE.height, width: w, height: h });

const TEXT_BLOCKS = [
  // room labels, one per quadrant
  px(0.16, 0.21, 'SL 104'),
  px(0.41, 0.21, 'B'),
  px(0.16, 0.56, 'P'),
  px(0.41, 0.56, 'AM'),
  // a two-column legend table, off to the right
  px(0.70, 0.10, 'SL', 20), px(0.76, 0.10, 'Strata Lot', 70),
  px(0.70, 0.14, 'B', 20), px(0.76, 0.14, 'Balcony', 60),
  px(0.70, 0.18, 'P', 20), px(0.76, 0.18, 'Parking', 60),
  px(0.70, 0.22, 'AM', 20), px(0.76, 0.22, 'Amenity', 60),
  // noise the pipeline must ignore
  px(0.30, 0.02, '1:100', 40),
  px(0.90, 0.90, 'N', 12),
  px(0.16, 0.30, '3600mm', 50),
];

const LEGEND_REGION = { x: 0.66, y: 0.06, width: 0.28, height: 0.22 };
const BLUEPRINT_REGION = { x: 0.0, y: 0.0, width: 0.6, height: 0.85 };

// NO provider is configured — which is now a real, supported, HONEST state rather than a cue to
// substitute a mock. The deterministic half of the pipeline (the drawing's own line work, its own
// text layer, the project's own legend, the ontology) still does real work; the AI stage is
// skipped and says so. That is the contract these tests hold the pipeline to.
const CONFIG = loadAiConfig({ AI_MAX_RETRIES: '0' });

// A provider that IS configured, for the tests that exercise the live path. It is a fake HTTP
// transport, not a fake provider: the real OpenAIProvider builds the real request and parses the
// real response shape — only the socket is replaced. A "MockProvider" that invents spaces is
// exactly what this system must never contain.
const liveConfig = (spaces) =>
  loadAiConfig({ AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test', AI_MAX_RETRIES: '0' });

const fakeOpenAI = (spaces) => ({
  fetchImpl: async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify({ spaces }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 20 },
    }),
  }),
});

const baseInput = (overrides = {}) => ({
  image: IMAGE,
  pageSize: PAGE,
  pageNumber: 1,
  textBlocks: TEXT_BLOCKS,
  segments: SEGMENTS,
  blueprintRegion: BLUEPRINT_REGION,
  legendRegion: LEGEND_REGION,
  knowledge: defaultKnowledge(),
  ontology: ONTOLOGY,
  ...overrides,
});

async function analyse(overrides) {
  return new BlueprintAnalysisPipeline(CONFIG).run(baseInput(overrides));
}

async function analyseLive(spaces, overrides) {
  return new BlueprintAnalysisPipeline(liveConfig(), fakeOpenAI(spaces)).run(baseInput(overrides));
}

// ---------------------------------------------------------------------------

test('with NO provider connected: the deterministic pipeline still works, and NOTHING is faked', async () => {
  const result = await analyse();

  // The honest report. There is no `mock: true` any more, because there is no mock — the AI stage
  // simply did not run, and the result says which provider it would have used (none).
  assert.equal(result.ai.configured, false);
  assert.equal(result.ai.provider, null, 'no provider ran, and none is claimed');
  assert.ok(
    result.warnings.some((w) => /no ai provider is connected/i.test(w)),
    'the user is told why, in words they can act on'
  );

  // What DID run is real: the drawing's own wall lines traced into closed rooms, named from the
  // drawing's own text. That is measurement engineering, not AI, and it is never sold as AI.
  assert.ok(result.proposals.length > 0, 'the geometry is real and still yields proposals');
  assert.ok(
    result.proposals.every((p) => !String(p.source).startsWith('model:')),
    'no proposal may be attributed to a model that never ran'
  );

  // Every stage is REPORTED — including the one that was skipped. The workflow the UI draws must
  // not quietly omit the step that did not happen.
  const stages = result.trace.map((t) => t.stage);
  assert.deepEqual(stages, ['prepare', 'ocr', 'legend', 'boundaries', 'ai', 'classify']);
  assert.equal(result.trace.find((t) => t.stage === 'ai').skipped, true);
  assert.ok(result.trace.every((t) => t.ok !== false), 'no stage should have failed');
});

test('with a provider connected: the model runs, and its answer is attributed to it', async () => {
  const result = await analyseLive([
    {
      label: 'SL 104',
      points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.1 }, { x: 0.3, y: 0.3 }, { x: 0.1, y: 0.3 }],
      confidence: 0.9,
    },
  ]);

  assert.equal(result.ai.configured, true);
  assert.equal(result.ai.provider, 'openai');
  assert.ok(result.ai.usage.inputTokens > 0, 'real usage is reported, because a real call was made');

  const fromModel = result.proposals.find((p) => String(p.source).startsWith('model:'));
  assert.ok(fromModel, 'the model’s own spaces come back attributed to the model');
  assert.equal(fromModel.status, 'PENDING', 'and still nothing is auto-approved');
});

test('OCR: the PDF text layer is preferred over any OCR engine, and read exactly', async () => {
  const result = await analyse();

  assert.equal(result.ocr.engine, 'pdf-text-layer');
  assert.ok(result.ocr.blocks.length >= 4);
  // Embedded text is read, not recognised — so no invented characters and no OCR warning.
  assert.ok(!result.warnings.some((w) => /no OCR engine/i.test(w)));
});

test('legend detection: the two-column legend table is parsed into abbreviation → meaning', async () => {
  const result = await analyse();

  const byAbbreviation = Object.fromEntries(result.legend.map((e) => [e.abbreviation, e.meaning]));
  assert.equal(byAbbreviation.SL, 'Strata Lot');
  assert.equal(byAbbreviation.B, 'Balcony');
  assert.equal(byAbbreviation.P, 'Parking');
  assert.equal(byAbbreviation.AM, 'Amenity');
});

test('legend entries arrive as SUGGESTIONS — never silently written into knowledge', async () => {
  const result = await analyse();
  assert.ok(result.legend.length > 0);
  for (const entry of result.legend) {
    assert.equal(entry.approved, false, 'a detected legend row must await the user');
    assert.equal(entry.source, 'ai');
    assert.ok(entry.confidence > 0 && entry.confidence <= 1);
    assert.ok(['high', 'medium', 'low'].includes(entry.band));
  }
});

test('boundaries: the four rooms are traced from the drawing’s own wall lines', async () => {
  const result = await analyse();

  const traced = result.proposals.filter((p) => p.source === 'geometry');
  assert.equal(traced.length, 4, 'a 2×2 grid of walls is four rooms');
  assert.ok(result.boundaries.outerPerimeter, 'and the external perimeter is reported');
  assert.equal(result.boundaries.stats.regions, 4);
});

test('the label inside each room names that room', async () => {
  const result = await analyse();
  const labels = result.proposals.map((p) => p.rawLabel).filter(Boolean).sort();
  assert.deepEqual(labels, ['AM', 'B', 'P', 'SL 104']);
});

test('dimensions, the scale note and the north arrow are NOT treated as spaces', async () => {
  const result = await analyse();
  const labels = result.proposals.map((p) => p.rawLabel);

  assert.ok(!labels.includes('3600mm'), 'a dimension string is not a space');
  assert.ok(!labels.includes('1:100'), 'the scale is not a space');
  assert.ok(!labels.includes('N'), 'the north arrow is not a space');
});

test('nothing inside the legend region is proposed as a space', async () => {
  const result = await analyse();
  for (const proposal of result.proposals) {
    const inLegend = proposal.points.every(
      (p) =>
        p.x >= LEGEND_REGION.x &&
        p.x <= LEGEND_REGION.x + LEGEND_REGION.width &&
        p.y >= LEGEND_REGION.y &&
        p.y <= LEGEND_REGION.y + LEGEND_REGION.height
    );
    assert.equal(inLegend, false, `"${proposal.label}" was proposed inside the legend`);
  }
});

test('classification: labels map onto the shared ontology via the ontology’s own names', async () => {
  // With no knowledge yet, "B" means nothing — it is not a word. It stays unclassified rather
  // than being guessed at. THAT is what the Knowledge file is for.
  const result = await analyse();
  const balcony = result.proposals.find((p) => p.rawLabel === 'B');
  assert.equal(balcony.buildingElementTypeId, null, 'an undefined abbreviation must not be guessed');
});

test('classification: once the legend is approved, the SAME labels classify correctly', async () => {
  // This is the whole point of Project Knowledge (TASK 5) — the project’s memory changes what
  // the identical drawing means.
  const knowledge = parseKnowledge({
    ...defaultKnowledge(),
    legend: [
      { abbreviation: 'SL', meaning: 'Strata Lot', buildingElementTypeCode: 'apartment', approved: true, source: 'user' },
      { abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' },
      { abbreviation: 'P', meaning: 'Parking', approved: true, source: 'user' },
      { abbreviation: 'AM', meaning: 'Amenity', buildingElementTypeCode: 'common-area', approved: true, source: 'user' },
    ],
  });

  const result = await analyse({ knowledge });
  const byLabel = Object.fromEntries(result.proposals.map((p) => [p.rawLabel, p]));

  // "SL 104" → the abbreviation is SL → the legend pins it to the `apartment` element type.
  assert.equal(byLabel['SL 104'].buildingElementTypeId, 'type-apartment');
  assert.equal(byLabel['SL 104'].buildingCategoryId, 'cat-space');
  assert.equal(byLabel['SL 104'].matchedBy, 'knowledge-legend');

  // "B" has no explicit element code, so its MEANING ("Balcony") is resolved against the ontology.
  assert.equal(byLabel.B.buildingElementTypeId, 'type-balcony');
  assert.equal(byLabel.B.color, '#0ea5e9', 'and it inherits the element’s colour');

  assert.equal(byLabel.P.buildingElementTypeId, 'type-parking');
  assert.equal(byLabel.AM.buildingElementTypeId, 'type-common');
});

test('a knowledge RULE in plain words classifies too ("Treat P as Parking")', async () => {
  const knowledge = parseKnowledge({
    legend: [],
    rules: [{ id: 'r1', kind: 'map', text: 'Treat P as Parking', enabled: true }],
    notes: '',
  });

  const result = await analyse({ knowledge });
  const parking = result.proposals.find((p) => p.rawLabel === 'P');
  assert.equal(parking.buildingElementTypeId, 'type-parking');
  assert.equal(parking.matchedBy, 'knowledge-rule');
});

test('confidence: every proposal is banded, and NONE is auto-approved', async () => {
  const result = await analyse();

  for (const proposal of result.proposals) {
    assert.ok(['high', 'medium', 'low'].includes(proposal.band));
    assert.equal(proposal.status, 'PENDING', 'the AI never commits anything');
    assert.equal(proposal.requiresApproval, true, 'not even a high-confidence one');
    assert.ok(proposal.confidence >= 0 && proposal.confidence <= 1);
    assert.ok(proposal.color === null || /^#[0-9a-f]{6}$/i.test(proposal.color));
  }
});

test('a classified proposal is more confident than an unclassified one', async () => {
  const knowledge = parseKnowledge({
    legend: [{ abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' }],
    rules: [],
    notes: '',
  });
  const result = await analyse({ knowledge });

  const classified = result.proposals.find((p) => p.rawLabel === 'B');
  const unclassified = result.proposals.find((p) => p.rawLabel === 'AM');

  assert.ok(classified.buildingElementTypeId);
  assert.equal(unclassified.buildingElementTypeId, null);
  assert.ok(
    classified.confidence > unclassified.confidence,
    'knowing WHAT a space is should make us more sure of it'
  );
});

test('geometry is normalized 0..1 and closed, ready for the measurement engine', async () => {
  const result = await analyse();

  for (const proposal of result.proposals) {
    assert.ok(proposal.points.length >= 3);
    for (const point of proposal.points) {
      assert.ok(point.x >= 0 && point.x <= 1, `x out of range: ${point.x}`);
      assert.ok(point.y >= 0 && point.y <= 1, `y out of range: ${point.y}`);
    }
    // The ring must not repeat its first vertex at the end — the measurement engine closes it.
    const first = proposal.points[0];
    const last = proposal.points.at(-1);
    assert.ok(Math.abs(first.x - last.x) > 1e-6 || Math.abs(first.y - last.y) > 1e-6);
  }
});

test('with no wall geometry, spaces are ESTIMATED from labels — and say so, at low confidence', async () => {
  const result = await analyse({ segments: [] });

  assert.ok(result.proposals.length > 0, 'a flat scan still yields something to work with');
  const estimated = result.proposals.filter((p) => p.source === 'label-cell');
  assert.ok(estimated.length > 0);
  for (const proposal of estimated) {
    assert.ok(proposal.confidence < 0.6, 'an estimate must not masquerade as a measurement');
    assert.match(proposal.reasoning, /reshape/i);
  }
  assert.ok(result.warnings.some((w) => /no vector line work/i.test(w)));
  // And it says what it DID instead — the raster was segmented; it did not simply give up.
  assert.equal(result.boundaries.geometry.source, 'raster-segmentation');
});

test('a scanned page with no text and no OCR engine reads nothing — and does not invent it', async () => {
  const result = await analyse({ textBlocks: [] });

  assert.equal(result.ocr.blocks.length, 0);
  // A scan is READ (Tesseract ships with the server) — and the user is told it was read by OCR,
  // because an OCR mis-read is a thing a quantity surveyor must be able to anticipate.
  assert.ok(result.warnings.some((w) => /scan/i.test(w)));
  // The geometry is still real, so the rooms are still found — just unnamed.
  assert.equal(result.proposals.length, 4);
  assert.ok(result.proposals.every((p) => p.label.startsWith('Space ')));
  assert.ok(result.proposals.every((p) => p.buildingElementTypeId === null));
});

test('the analysis is deterministic — the same drawing always yields the same proposals', async () => {
  const first = await analyse();
  const second = await analyse();
  assert.deepEqual(
    first.proposals.map((p) => ({ label: p.label, points: p.points, confidence: p.confidence })),
    second.proposals.map((p) => ({ label: p.label, points: p.points, confidence: p.confidence }))
  );
});

test('a cropped image is reprojected back onto the page, so boundaries land in the right place', async () => {
  // Analyse only the left half of the page. Everything must still come back in PAGE coordinates.
  const imageRegion = { x: 0, y: 0, width: 0.5, height: 1 };
  const result = await analyse({ imageRegion, segments: SEGMENTS, textBlocks: TEXT_BLOCKS });

  for (const proposal of result.proposals) {
    for (const point of proposal.points) {
      assert.ok(point.x >= 0 && point.x <= 1);
      assert.ok(point.y >= 0 && point.y <= 1);
    }
  }
  // The traced rooms come from page-space segments, so they are unaffected by the crop.
  const traced = result.proposals.filter((p) => p.source === 'geometry');
  assert.equal(traced.length, 4);
});

test('a provider that blows up does not lose the run — geometry still proposes', async () => {
  const exploding = {
    fetchImpl: async () => {
      throw new Error('network is down');
    },
  };
  const config = loadAiConfig({ AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test', AI_MAX_RETRIES: '0' });
  const result = await new BlueprintAnalysisPipeline(config, exploding).run(baseInput());

  assert.ok(result.warnings.some((w) => /AI provider failed/i.test(w)));
  assert.equal(result.proposals.length, 4, 'the drawing’s own geometry is still real');
  assert.equal(result.trace.find((t) => t.stage === 'ai').ok, false);
});

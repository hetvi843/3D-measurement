// ASC 3D Takeoff — persistent room templates.
//
// A room the user recognises once becomes project memory: the reference they pick is saved as a
// TEMPLATE (its geometric fingerprint + the element it classifies as), and every future analysis
// reuses it automatically. The user does not re-define the same room per page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BlueprintAnalysisPipeline } from '../src/ai/pipeline/BlueprintAnalysisPipeline.js';
import { loadAiConfig } from '../src/ai/ai.config.js';
import { defaultKnowledge, parseKnowledge, approvedTemplates } from '../src/ai/knowledge/knowledgeSchema.js';
import { pngDataUrl } from './fixtures/png.js';
import { TYPICAL, PAGE, analysisInput } from './fixtures/stratatower.js';

const CONFIG = loadAiConfig({ OCR_PROVIDER: 'auto', AI_MAX_RETRIES: '0' });
const IMAGE = pngDataUrl(PAGE.width, PAGE.height);

const LEGEND_SL = parseKnowledge({
  ...defaultKnowledge(),
  legend: [{ abbreviation: 'SL', meaning: 'Strata Lot', buildingElementTypeCode: 'strata-lot', approved: true, source: 'user' }],
});

const analyse = (overrides = {}, knowledge = defaultKnowledge()) =>
  new BlueprintAnalysisPipeline(CONFIG).run(analysisInput(TYPICAL, IMAGE, { knowledge, ...overrides }));

// ---------------------------------------------------------------------------

test('the knowledge schema stores templates and keeps one per label code', () => {
  const knowledge = parseKnowledge({
    templates: [
      { label: 'SL 501', labelKey: 'SL', buildingElementTypeCode: 'strata-lot', signature: { labelKey: 'SL', area: 0.09 } },
      { label: 'SL 999', labelKey: 'SL', buildingElementTypeCode: 'strata-lot', signature: { labelKey: 'SL', area: 0.10 } },
      { label: 'B', labelKey: 'B', signature: { labelKey: 'B', area: 0.014 } },
    ],
  });
  assert.equal(knowledge.templates.length, 2, 'one template per code — the latest SL wins');
  assert.ok(knowledge.templates.every((t) => t.id), 'each template gets an id');
  assert.equal(approvedTemplates(knowledge).length, 2);
});

test('a reference analysis returns the chosen room as a saveable template', async () => {
  const base = await analyse({}, LEGEND_SL);
  const sl = base.proposals.find((p) => p.rawLabel === 'SL 501');

  const run = await analyse({ reference: { points: sl.points, label: 'SL 501' } }, LEGEND_SL);

  assert.ok(run.referenceTemplate, 'the reference is described as a template');
  assert.equal(run.referenceTemplate.labelKey, 'SL');
  assert.equal(run.referenceTemplate.buildingElementTypeCode, 'strata-lot', 'it captures the element it classifies as');
  assert.ok(run.referenceTemplate.signature.area > 0, 'and its geometric fingerprint');
});

test('a saved template auto-classifies matching rooms on a later page — no re-definition', async () => {
  // Build the template exactly as the reference run would, then analyse a page that has NO legend.
  const base = await analyse({}, LEGEND_SL);
  const sl = base.proposals.find((p) => p.rawLabel === 'SL 501');
  const { referenceTemplate } = await analyse({ reference: { points: sl.points, label: 'SL 501' } }, LEGEND_SL);

  // The project now REMEMBERS the template, but its legend does NOT define "SL". Without the
  // template, these rooms would be unclassified; with it, they are recognised.
  const memoryOnly = parseKnowledge({ ...defaultKnowledge(), templates: [referenceTemplate] });
  const result = await analyse({}, memoryOnly);

  const lots = result.proposals.filter((p) => (p.rawLabel || '').startsWith('SL'));
  assert.ok(lots.length >= 3, 'the strata lots are present');
  for (const lot of lots) {
    assert.equal(lot.buildingElementName, 'Strata Lot', `${lot.rawLabel} was not recognised from the template`);
    assert.equal(lot.matchedBy, 'template');
    assert.match(lot.reasoning, /saved room template/i);
  }

  // And the template NEVER leaks onto an unrelated room: a corridor (classified by its own
  // ontology alias) is never touched by the SL template, and is certainly not a strata lot.
  const corridor = result.proposals.find((p) => p.rawLabel === 'CORR');
  assert.ok(corridor);
  assert.notEqual(corridor.matchedBy, 'template', 'the code-gated SL template does not touch a corridor');
  assert.notEqual(corridor.buildingElementName, 'Strata Lot');
});

test('without any template, the same no-legend page leaves the lots unclassified (proves the template did it)', async () => {
  const result = await analyse({}, defaultKnowledge());
  const lots = result.proposals.filter((p) => (p.rawLabel || '').startsWith('SL'));
  assert.ok(lots.length >= 3);
  assert.ok(lots.every((p) => p.buildingElementTypeId === null), 'no legend, no template → unclassified');
});

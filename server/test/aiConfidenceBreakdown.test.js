// ASC 3D Takeoff — honest, decomposed confidence (TASK 10: "what is 97?").
//
// Every proposal must carry not one opaque percentage but the three independent certainties it is
// made of — of the SHAPE, the TEXT and the CLASSIFICATION — an overall, and the reasons behind
// each. A signal that does not apply (no label read) is null, not a misleading zero.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BlueprintAnalysisPipeline } from '../src/ai/pipeline/BlueprintAnalysisPipeline.js';
import { loadAiConfig } from '../src/ai/ai.config.js';
import { defaultKnowledge, parseKnowledge } from '../src/ai/knowledge/knowledgeSchema.js';
import { pngDataUrl } from './fixtures/png.js';
import { TYPICAL, PAGE, analysisInput } from './fixtures/stratatower.js';

const CONFIG = loadAiConfig({ OCR_PROVIDER: 'auto', AI_MAX_RETRIES: '0' });
const IMAGE = pngDataUrl(PAGE.width, PAGE.height);
const LEGEND = parseKnowledge({
  ...defaultKnowledge(),
  legend: [{ abbreviation: 'SL', meaning: 'Strata Lot', buildingElementTypeCode: 'strata-lot', approved: true, source: 'user' }],
});
const analyse = (knowledge = LEGEND) => new BlueprintAnalysisPipeline(CONFIG).run(analysisInput(TYPICAL, IMAGE, { knowledge }));

test('every proposal carries geometry / OCR / classification / overall, and reasons', async () => {
  const result = await analyse();

  for (const proposal of result.proposals) {
    const bd = proposal.confidenceBreakdown;
    assert.ok(bd, `${proposal.label} has no breakdown`);
    assert.equal(bd.overall, proposal.confidence, 'overall matches the value the band acts on');
    assert.ok(bd.geometry > 0 && bd.geometry <= 1, 'geometry is a real certainty');
    assert.ok(Array.isArray(proposal.confidenceFactors) && proposal.confidenceFactors.length > 0);
    for (const factor of proposal.confidenceFactors) {
      assert.ok(typeof factor.text === 'string' && factor.text.length > 0);
      assert.ok(typeof factor.ok === 'boolean');
    }
  }
});

test('a traced, legend-classified lot reads high on all three signals', async () => {
  const result = await analyse();
  const lot = result.proposals.find((p) => p.rawLabel === 'SL 501');

  assert.ok(lot);
  assert.ok(lot.confidenceBreakdown.geometry >= 0.9, 'the boundary was traced from wall lines');
  assert.ok(lot.confidenceBreakdown.ocr >= 0.6, 'its label was read');
  assert.ok(lot.confidenceBreakdown.classification >= 0.9, 'and the legend classified it');
  assert.ok(lot.confidenceFactors.some((f) => /traced/i.test(f.text)));
  assert.ok(lot.confidenceFactors.some((f) => /legend/i.test(f.text)));
});

test('an UNCLASSIFIED, unlabelled space reports null OCR and null classification — not a fake zero', async () => {
  // No legend at all, and the pipeline finds real rooms the OCR could not name.
  const result = await new BlueprintAnalysisPipeline(CONFIG).run(
    analysisInput(TYPICAL, IMAGE, { knowledge: defaultKnowledge(), textBlocks: [] })
  );
  const unnamed = result.proposals.find((p) => p.source === 'geometry-unlabelled');
  assert.ok(unnamed, 'expected an unnamed traced space');
  assert.equal(unnamed.confidenceBreakdown.ocr, null, 'no text read → null, not 0%');
  assert.equal(unnamed.confidenceBreakdown.classification, null, 'nothing classified it → null');
  assert.ok(unnamed.confidenceBreakdown.geometry >= 0.9, 'but the traced shape is still trustworthy');
  assert.ok(unnamed.confidenceFactors.some((f) => /no text label/i.test(f.text)));
});

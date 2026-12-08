// ASC 3D Takeoff — AiService integration (TASK 17).
//
// Exercises the WORKFLOW rather than the algorithms: run an analysis, persist it, review the
// proposals, gate the low-confidence ones, hand back measurement seeds, close the provenance
// loop, and learn from a correction. The repository is faked (an in-memory store) so the whole
// review workflow is tested without a database, but the service, the pipeline, the classifier
// and the mock provider are all the real ones.
//
// The invariant under test, above everything else: NOTHING the AI produces becomes a
// measurement without an explicit human approval.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'zlib';
import { AiService } from '../src/services/AiService.js';
import { loadAiConfig } from '../src/ai/ai.config.js';
import { defaultKnowledge, parseKnowledge } from '../src/ai/knowledge/knowledgeSchema.js';

// --- a real 1000×800 PNG (prepareImage parses the header, so it must be genuine) -------------
function png(width, height) {
  const crc32 = (buf) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  const raw = Buffer.alloc((width + 1) * height);
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

const PAGE = { width: 1000, height: 800 };
const IMAGE = png(PAGE.width, PAGE.height);

const ONTOLOGY = {
  categories: [{ id: 'cat-space', name: 'Space', code: 'space' }],
  types: [
    { id: 't-balcony', name: 'Balcony', code: 'balcony', color: '#0ea5e9', buildingCategoryId: 'cat-space' },
    { id: 't-apartment', name: 'Apartment', code: 'apartment', color: '#6366f1', buildingCategoryId: 'cat-space' },
  ],
  subtypes: [],
};

const seg = (x1, y1, x2, y2) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
const SEGMENTS = [
  seg(0.1, 0.1, 0.9, 0.1), seg(0.9, 0.1, 0.9, 0.9),
  seg(0.9, 0.9, 0.1, 0.9), seg(0.1, 0.9, 0.1, 0.1),
  seg(0.5, 0.1, 0.5, 0.9),
];
const px = (x, y, text) => ({ text, x: x * PAGE.width, y: y * PAGE.height, width: 40, height: 14 });
const TEXT = [px(0.28, 0.48, 'B 1'), px(0.68, 0.48, 'B 2')];

const CONTEXT = { userId: 'user-1', companyId: 'co-1', isScoped: true };
const CONFIG = loadAiConfig({ OCR_PROVIDER: 'auto', AI_MAX_RETRIES: '0' });

// --- fake persistence -------------------------------------------------------
function makeRepo() {
  const runs = new Map();
  const proposals = new Map();
  let n = 0;

  return {
    store: { runs, proposals },
    async findProject() {
      return { id: 'proj-1', name: 'Tower A' };
    },
    async findDrawing() {
      return { id: 'draw-1' };
    },
    async loadOntology() {
      return ONTOLOGY;
    },
    async createRun(_ctx, data) {
      const run = { id: `run-${++n}`, ...data, createdAt: new Date() };
      runs.set(run.id, run);
      return run;
    },
    async completeRun(_ctx, runId, { run, proposals: rows }) {
      const existing = { ...runs.get(runId), ...run };
      runs.set(runId, existing);
      const saved = rows.map((row) => {
        const proposal = { id: `p-${++n}`, ...row, createdAt: new Date() };
        proposals.set(proposal.id, proposal);
        return proposal;
      });
      return { ...existing, proposals: saved };
    },
    async failRun(_ctx, runId, error) {
      runs.set(runId, { ...runs.get(runId), status: 'FAILED', error });
    },
    async supersedePending() {
      return { count: 0 };
    },
    async listProposals(_ctx, { status = null } = {}) {
      return [...proposals.values()].filter((p) => (status ? p.status === status : true));
    },
    async getProposal(_ctx, id) {
      return proposals.get(id) ?? null;
    },
    async updateProposal(_ctx, id, data) {
      const existing = proposals.get(id);
      if (!existing) return null;
      const updated = { ...existing, ...data };
      proposals.set(id, updated);
      return updated;
    },
    async updateProposals(_ctx, ids, data) {
      return ids.map((id) => {
        const updated = { ...proposals.get(id), ...data };
        proposals.set(id, updated);
        return updated;
      });
    },
  };
}

function makeKnowledgeService(initial = defaultKnowledge()) {
  let current = parseKnowledge(initial);
  return {
    async get() {
      return { projectId: 'proj-1', projectName: 'Tower A', ...current };
    },
    async update(_ctx, _projectId, next) {
      current = parseKnowledge(next);
      return current;
    },
    current: () => current,
  };
}

const analyzeInput = () => ({
  projectId: 'proj-1',
  drawingId: 'draw-1',
  pageClientId: 'page-1',
  pageNumber: 1,
  image: IMAGE,
  pageSize: PAGE,
  textBlocks: TEXT,
  segments: SEGMENTS,
});

function makeService(knowledge) {
  const repo = makeRepo();
  const knowledgeService = makeKnowledgeService(knowledge);
  const service = new AiService(repo, knowledgeService, { config: CONFIG });
  return { service, repo, knowledgeService };
}

// ---------------------------------------------------------------------------

test('analyze persists the run and its proposals, all PENDING', async () => {
  const { service, repo } = makeService();
  const result = await service.analyze(CONTEXT, analyzeInput());

  assert.equal(result.run.status, 'SUCCEEDED');
  assert.equal(result.proposals.length, 2, 'the shared wall makes two rooms');

  for (const proposal of result.proposals) {
    assert.equal(proposal.status, 'PENDING');
    assert.equal(proposal.requiresApproval, true);
  }
  assert.equal(repo.store.runs.size, 1);
  assert.equal(repo.store.proposals.size, 2);
});

test('a reference analysis saves the chosen room as a reusable template in project memory', async () => {
  // With "B" known, the reference room classifies — so the saved template carries its element.
  const { service, knowledgeService } = makeService({
    legend: [{ abbreviation: 'B', meaning: 'Balcony', buildingElementTypeCode: 'balcony', approved: true, source: 'user' }],
  });

  const first = await service.analyze(CONTEXT, analyzeInput());
  const room = first.proposals.find((p) => (p.rawLabel || '').startsWith('B'));
  assert.ok(room, 'expected a B-labelled room to use as the reference');

  await service.analyze(CONTEXT, { ...analyzeInput(), reference: { points: room.points, label: room.rawLabel } });

  const templates = knowledgeService.current().templates;
  assert.equal(templates.length, 1, 'the reference is persisted once, into the same knowledge document');
  assert.equal(templates[0].labelKey, 'B');
  assert.equal(templates[0].buildingElementTypeCode, 'balcony', 'and it remembers what the room IS');
  assert.ok(templates[0].signature.area > 0, 'with its geometric fingerprint');
});

test('a failed analysis leaves a FAILED run behind, not a hole', async () => {
  const { service, repo } = makeService();

  await assert.rejects(() =>
    service.analyze(CONTEXT, { ...analyzeInput(), image: 'data:image/png;base64,bm90LWEtcG5n' })
  );

  const [run] = [...repo.store.runs.values()];
  assert.equal(run.status, 'FAILED');
  assert.ok(run.error);
});

test('approving returns measurement SEEDS — the service never writes a measurement itself', async () => {
  // With the legend known, both "B n" spaces classify — which lifts them out of the low band.
  const { service } = makeService({
    legend: [{ abbreviation: 'B', meaning: 'Balcony', approved: true, source: 'user' }],
  });

  const { proposals } = await service.analyze(CONTEXT, analyzeInput());
  const ids = proposals.map((p) => p.id);

  const result = await service.review(CONTEXT, 'proj-1', { proposalIds: ids, action: 'approve', force: true });

  assert.equal(result.updated.length, 2);
  assert.ok(result.updated.every((p) => p.status === 'APPROVED'));

  // The seeds carry geometry + classification and nothing else. The CLIENT builds the
  // measurement, through the existing measurement engine.
  assert.equal(result.measurementSeeds.length, 2);
  for (const seed of result.measurementSeeds) {
    assert.ok(seed.proposalId && seed.name);
    assert.ok(Array.isArray(seed.points) && seed.points.length >= 3);
    assert.equal(seed.buildingElementTypeId, 't-balcony');
    assert.equal(seed.buildingElementName, 'Balcony');
  }
});

test('a TRACED but unnamed space is MEDIUM, not low — the shape is trustworthy, the label is not', async () => {
  // Worth pinning down, because it is the distinction the whole confidence model rests on:
  // "how sure am I of this boundary" and "how sure am I of what it IS" are separate questions.
  // A room traced from the drawing's own wall lines is a real room even when nothing named it.
  const { service } = makeService();
  const { proposals } = await service.analyze(CONTEXT, analyzeInput());

  assert.ok(proposals.every((p) => p.source === 'geometry'));
  assert.ok(proposals.every((p) => p.buildingElementTypeId === null), 'unclassified: "B" means nothing yet');
  assert.ok(proposals.every((p) => p.band === 'medium'), proposals.map((p) => `${p.label}:${p.band}`).join(', '));
});

// A page with NO line work (a scan): boundaries can only be ESTIMATED from where the labels sit.
// This is the case the low-confidence gate exists for.
const scannedInput = () => ({ ...analyzeInput(), segments: [] });

test('a LOW-confidence proposal cannot be swept up by a bulk approve', async () => {
  const { service } = makeService();
  const { proposals } = await service.analyze(CONTEXT, scannedInput());

  const low = proposals.filter((p) => p.band === 'low');
  assert.ok(low.length > 0, 'a boundary estimated from a label position is low confidence');
  assert.ok(low.every((p) => p.bulkApprovable === false));

  await assert.rejects(
    () =>
      service.review(CONTEXT, 'proj-1', {
        proposalIds: proposals.map((p) => p.id),
        action: 'approve',
        force: false,
      }),
    (err) => err.code === 'AI_LOW_CONFIDENCE_REVIEW_REQUIRED' && err.status === 400
  );
});

test('…but it CAN be approved individually, which is an explicit decision', async () => {
  const { service } = makeService();
  const { proposals } = await service.analyze(CONTEXT, scannedInput());
  const low = proposals.find((p) => p.band === 'low');

  const result = await service.review(CONTEXT, 'proj-1', {
    proposalIds: [low.id],
    action: 'approve',
    force: true,
  });

  assert.equal(result.updated[0].status, 'APPROVED');
  assert.equal(result.measurementSeeds.length, 1);
});

test('rejecting produces no measurement seeds at all', async () => {
  const { service } = makeService();
  const { proposals } = await service.analyze(CONTEXT, analyzeInput());

  const result = await service.review(CONTEXT, 'proj-1', {
    proposalIds: proposals.map((p) => p.id),
    action: 'reject',
  });

  assert.ok(result.updated.every((p) => p.status === 'REJECTED'));
  assert.deepEqual(result.measurementSeeds, []);
});

test('editing a proposal re-derives its classification from the ontology, not from the client', async () => {
  const { service } = makeService();
  const { proposals } = await service.analyze(CONTEXT, analyzeInput());

  // The client sends a colour that disagrees with the element it points at. The element wins for
  // the NAME and category; an explicit colour override is still honoured (it is a user choice).
  const updated = await service.updateProposal(CONTEXT, proposals[0].id, {
    buildingElementTypeId: 't-apartment',
    label: 'Unit 104',
  });

  assert.equal(updated.buildingElementTypeId, 't-apartment');
  assert.equal(updated.buildingElementName, 'Apartment', 'the name comes from the ontology');
  assert.equal(updated.buildingCategoryId, 'cat-space');
  assert.equal(updated.label, 'Unit 104');
  assert.equal(updated.matchedBy, 'user');
  assert.equal(updated.confidence, 1, 'a human decision is certain');
  assert.equal(updated.band, 'high');
});

test('an already-approved proposal cannot be silently edited underneath the measurement', async () => {
  const { service } = makeService();
  const { proposals } = await service.analyze(CONTEXT, analyzeInput());
  await service.review(CONTEXT, 'proj-1', {
    proposalIds: [proposals[0].id],
    action: 'approve',
    force: true,
  });

  await assert.rejects(
    () => service.updateProposal(CONTEXT, proposals[0].id, { label: 'Sneaky' }),
    (err) => err.code === 'AI_PROPOSAL_APPROVED' && err.status === 409
  );
});

test('learning: correcting one B teaches the project and offers the other B', async () => {
  const { service, knowledgeService } = makeService();
  const { proposals } = await service.analyze(CONTEXT, analyzeInput());

  const first = proposals.find((p) => (p.rawLabel || p.label).startsWith('B'));
  assert.ok(first, 'expected a B-labelled proposal');

  const result = await service.learn(CONTEXT, 'proj-1', {
    proposalId: first.id,
    label: first.rawLabel,
    buildingElementTypeId: 't-balcony',
  });

  // It wrote an INSPECTABLE legend row into the project's memory.
  assert.equal(result.learned.abbreviation, 'B');
  assert.equal(result.learned.meaning, 'Balcony');
  assert.equal(knowledgeService.current().legend[0].abbreviation, 'B');

  // …and it SUGGESTS the other one. It has not changed it.
  assert.equal(result.similar.length, 1);
  const suggested = result.similar[0];
  assert.equal(suggested.to.buildingElementTypeId, 't-balcony');

  const stillPending = await service.listProposals(CONTEXT, 'proj-1', { status: 'PENDING' });
  const other = stillPending.find((p) => p.id === suggested.proposalId);
  assert.equal(other.buildingElementTypeId, null, 'the suggestion has NOT been applied yet');

  // The user approves the sweep.
  const applied = await service.applySimilar(CONTEXT, 'proj-1', {
    proposalIds: [suggested.proposalId],
    buildingElementTypeId: 't-balcony',
  });
  assert.equal(applied[0].buildingElementTypeId, 't-balcony');
  assert.equal(applied[0].band, 'high');
});

test('the provenance loop closes: an approved proposal records the measurement it became', async () => {
  const { service } = makeService();
  const { proposals } = await service.analyze(CONTEXT, analyzeInput());

  await service.review(CONTEXT, 'proj-1', {
    proposalIds: [proposals[0].id],
    action: 'approve',
    force: true,
  });

  const [linked] = await service.attachMeasurements(CONTEXT, 'proj-1', [
    { proposalId: proposals[0].id, measurementClientId: 'meas-abc' },
  ]);

  assert.equal(linked.measurementClientId, 'meas-abc');
});

test('status is credential-free, and an unconfigured system says so plainly', async () => {
  const { service } = makeService();
  const status = await service.status(CONTEXT);

  assert.equal(status.configured, false, 'nothing is connected, and nothing pretends to be');
  assert.equal(status.provider, null);

  // Credential-free. The payload DOES contain the string "apiKey" — the catalog lists it as a
  // field the UI must render a form control for — so the check that matters is that no VALUE in
  // it is a secret: no key material, no key-shaped token, anywhere.
  const serialized = JSON.stringify(status);
  assert.ok(!/sk-[A-Za-z0-9]/.test(serialized), 'no key material in the payload');
  assert.ok(!/"apiKey"\s*:\s*"[^"]+"/.test(serialized), 'no field named apiKey ever carries a value');
});

test('analyze REFUSES when no provider is connected — it does not fabricate an analysis', async () => {
  // The service is constructed WITHOUT a config override, so it resolves the tenant's real
  // configuration: nothing. The old system would have quietly run a mock and written proposals
  // that looked exactly like a real AI's. It now refuses, with a code the UI renders an empty
  // state from.
  const repo = makeRepo();
  const service = new AiService(repo, makeKnowledgeService(), {
    configService: {
      resolve: async () => ({
        config: CONFIG,
        configured: false,
        provider: null,
        source: null,
        reason: 'No AI provider is connected. An administrator can connect one in Settings → AI Configuration.',
      }),
      status: async () => ({ configured: false, provider: null }),
    },
  });

  await assert.rejects(
    () => service.analyze(CONTEXT, analyzeInput()),
    (error) => error.code === 'AI_PROVIDER_NOT_CONFIGURED' && error.status === 409
  );

  assert.equal(repo.store.proposals.size, 0, 'and it wrote NOTHING');
});

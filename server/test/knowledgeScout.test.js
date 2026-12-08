// ASC 3D Takeoff — the Central Knowledge Repository and SCOUT.
//
//     Multiple Knowledge Sources → SCOUT → Knowledge Repository → Takeoff → JANUS → …
//
// The architectural promises, held to account:
//
//   1. Knowledge is INGESTED ONCE and read by every module. The same document ingested twice is
//      one document — duplication is prevented by the content hash, not by asking people nicely.
//   2. A document that cannot be read is FAILED, with its reason, and stays visible. It is never
//      silently indexed as empty (which would make it contribute nothing to every search, forever,
//      while looking perfectly healthy).
//   3. SCOUT RETRIEVES without any AI provider — retrieval is Postgres, not a model.
//   4. SCOUT never answers UNGROUNDED. No passages → no answer. No provider → the passages, and an
//      honest statement that it cannot write the answer up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KnowledgeService } from '../src/services/KnowledgeService.js';
import { ScoutAgent } from '../src/services/ScoutAgent.js';
import { chunkText, splitSentences, isHeading } from '../src/knowledge/chunker.js';
import { checksumOf } from '../src/knowledge/extractors.js';

const CONTEXT = { companyId: 'company-1', userId: 'user-1' };

// An in-memory KnowledgeRepository: the same contract, none of the Postgres. `search` is a plain
// keyword scan — the REAL one is a Postgres full-text query, which is exercised against the
// database, not here.
function makeRepo() {
  const sources = new Map();
  const documents = new Map();
  const chunks = [];
  let seq = 0;

  return {
    sources,
    documents,
    chunks,
    async listSources(_ctx, { projectId, archived = false } = {}) {
      return [...sources.values()]
        .filter((s) => (archived ? s.deletedAt != null : s.deletedAt == null))
        .filter((s) => !projectId || s.projectId === projectId || s.projectId === null);
    },
    async getSource(_ctx, id, { includeArchived = false } = {}) {
      const s = sources.get(id) ?? null;
      if (s && s.deletedAt != null && !includeArchived) return null;
      return s;
    },
    async archiveSource(_ctx, id) {
      const s = sources.get(id);
      if (!s || s.deletedAt != null) return null;
      s.deletedAt = new Date();
      return s;
    },
    async restoreSource(_ctx, id) {
      const s = sources.get(id);
      if (!s || s.deletedAt == null) return null;
      s.deletedAt = null;
      return s;
    },
    async createSource(_ctx, data) {
      const source = { id: `src-${++seq}`, documentCount: 0, chunkCount: 0, ...data };
      sources.set(source.id, source);
      return source;
    },
    async updateSource(_ctx, id, data) {
      const source = sources.get(id);
      if (!source) return null;
      Object.assign(source, data);
      return source;
    },
    async deleteSource(_ctx, id) {
      if (!sources.delete(id)) return null;
      return [];
    },
    async refreshCounts(_ctx, id) {
      const source = sources.get(id);
      if (!source) return null;
      source.documentCount = [...documents.values()].filter((d) => d.sourceId === id).length;
      source.chunkCount = chunks.filter((c) => c.sourceId === id).length;
      return source;
    },
    async listDocuments(_ctx, { sourceId } = {}) {
      return [...documents.values()].filter((d) => !sourceId || d.sourceId === sourceId);
    },
    async getDocument(_ctx, id) {
      return documents.get(id) ?? null;
    },
    async findDocumentByChecksum(_ctx, sourceId, checksum) {
      return [...documents.values()].find((d) => d.sourceId === sourceId && d.checksum === checksum) ?? null;
    },
    async saveDocument(_ctx, { document, chunks: incoming }) {
      const doc = { id: `doc-${++seq}`, ...document };
      documents.set(doc.id, doc);
      for (const chunk of incoming) {
        chunks.push({ ...chunk, id: `chunk-${++seq}`, documentId: doc.id, sourceId: doc.sourceId });
      }
      return doc;
    },
    async deleteDocument(_ctx, id) {
      const doc = documents.get(id);
      if (!doc) return null;
      documents.delete(id);
      return doc;
    },
    async search(_ctx, { query, limit }) {
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      return chunks
        // Archived sources are never retrieved.
        .filter((chunk) => sources.get(chunk.sourceId)?.deletedAt == null)
        .map((chunk) => {
          const text = chunk.text.toLowerCase();
          const score = terms.filter((term) => text.includes(term)).length;
          const doc = documents.get(chunk.documentId);
          const source = sources.get(chunk.sourceId);
          return {
            ...chunk,
            score,
            documentTitle: doc?.title,
            sourceName: source?.name,
            sourceType: source?.type,
          };
        })
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    },
    async stats() {
      return { sources: sources.size, documents: documents.size, chunks: chunks.length, failed: 0 };
    },
  };
}

const fakeProjectKnowledge = {
  async get() {
    return { legend: [{ abbreviation: 'B', meaning: 'Balcony' }], rules: [], notes: '' };
  },
  async update(_ctx, _id, knowledge) {
    return knowledge;
  },
};

const makeService = () => {
  const repo = makeRepo();
  return { repo, service: new KnowledgeService(repo, fakeProjectKnowledge) };
};

const MANUAL = [
  'Section 7 — Roof Coverings',
  '',
  'The modified bitumen membrane has an expected service life of 20 years under normal exposure. ' +
    'Inspect the flashings annually. Ponding water reduces the service life significantly and must ' +
    'be corrected within one season.',
  '',
  'Section 8 — Elevators',
  '',
  'The hydraulic elevator cylinder should be inspected every 5 years. Typical replacement occurs ' +
    'at 25 to 30 years of service.',
].join('\n');

// --- chunking ---------------------------------------------------------------

test('a document is split into passages that never end mid-sentence', () => {
  const chunks = chunkText(MANUAL, { maxChars: 160, minChars: 40 });

  assert.ok(chunks.length >= 2, 'a document this long is more than one passage');
  for (const chunk of chunks) {
    const body = chunk.text.split('\n').at(-1).trim();
    assert.match(body, /[.!?]$/, `a passage was cut mid-sentence: "${body.slice(-40)}"`);
  }
});

test('a passage carries its heading — the words alone do not say what they are about', () => {
  const chunks = chunkText(MANUAL, { maxChars: 200, minChars: 40 });
  const roof = chunks.find((c) => c.text.includes('bitumen'));

  assert.match(roof.text, /^Section 7 — Roof Coverings/);
  assert.equal(roof.locator.heading, 'Section 7 — Roof Coverings');
});

test('sentence splitting survives a technical document', () => {
  // "12.5 mm", "approx." and "e.g." are not sentence ends, and a chunker that thinks they are
  // produces fragments that mean nothing on their own.
  const sentences = splitSentences(
    'The slab is 12.5 mm thick. Replace approx. every 20 years. See Fig. 3 for details.'
  );
  assert.equal(sentences.length, 3);
  assert.match(sentences[1], /approx\. every 20 years\./);
});

test('a heading is recognised; a sentence is not mistaken for one', () => {
  assert.equal(isHeading('7.2 Roof Coverings'), true);
  assert.equal(isHeading('ELEVATOR MAINTENANCE'), true);
  assert.equal(isHeading('The membrane must be replaced every twenty years.'), false);
});

// --- ingestion --------------------------------------------------------------

test('a document is ingested once, chunked, and indexed', async () => {
  const { service, repo } = makeService();
  const source = await service.createSource(CONTEXT, {
    name: 'Acme Roofing Manual',
    type: 'MANUFACTURER_MANUAL',
  });

  const doc = await service.ingest(CONTEXT, source.id, { title: 'Roofing Manual', text: MANUAL });

  assert.equal(doc.status, 'INDEXED');
  assert.ok(doc.chunks > 0, 'it produced retrievable passages');
  assert.equal(repo.sources.get(source.id).syncStatus, 'SYNCED');
  assert.equal(repo.sources.get(source.id).documentCount, 1);
});

test('THE SAME DOCUMENT TWICE IS ONE DOCUMENT — knowledge is not duplicated', async () => {
  const { service, repo } = makeService();
  const source = await service.createSource(CONTEXT, { name: 'Codes', type: 'BUILDING_CODE' });

  await service.ingest(CONTEXT, source.id, { title: 'Plumbing Code 2024', text: MANUAL });

  await assert.rejects(
    () => service.ingest(CONTEXT, source.id, { title: 'Plumbing Code 2024 (copy)', text: MANUAL }),
    (error) => error.code === 'KNOWLEDGE_DOCUMENT_DUPLICATE'
  );

  assert.equal(repo.documents.size, 1, 'one set of bytes, one document, one truth');
});

test('an unreadable document is FAILED with its reason — never silently indexed as empty', async () => {
  const { service } = makeService();
  const source = await service.createSource(CONTEXT, { name: 'Specs', type: 'PRODUCT_SPEC' });

  // A file type nothing can read yet. The failure is recorded ON the document, so the user can
  // see that their spec sheet is contributing nothing — instead of it looking healthy forever.
  const doc = await service.ingest(CONTEXT, source.id, {
    title: 'Spec sheet',
    content: 'data:application/vnd.ms-excel;base64,AAAA',
  });

  assert.equal(doc.status, 'FAILED');
  assert.match(doc.statusError, /cannot be read yet/i);
  assert.equal(doc.hasOriginal, false);
});

test('a company-wide source is visible to a project without being copied into it', async () => {
  const { service } = makeService();

  // Uploaded once, at the company level — the building code every project needs.
  await service.createSource(CONTEXT, { name: 'BC Building Code', type: 'BUILDING_CODE' });
  // And one belonging to a single project.
  await service.createSource(CONTEXT, {
    name: 'Site inspection, March',
    type: 'INSPECTION_REPORT',
    projectId: 'project-1',
  });

  const visible = await service.listSources(CONTEXT, { projectId: 'project-1' });

  assert.equal(visible.length, 2, 'the project sees its own knowledge AND the company-wide kind');
  assert.deepEqual(visible.map((s) => s.scope).sort(), ['COMPANY', 'PROJECT']);
});

// --- SCOUT ------------------------------------------------------------------

const unconfigured = {
  async resolve() {
    return {
      configured: false,
      provider: null,
      source: null,
      reason: 'No AI provider is connected. An administrator can connect one in Settings → AI Configuration.',
      config: {},
    };
  },
  async status() {
    return { configured: false, provider: null, model: null, reason: 'No AI provider is connected.' };
  },
};

// A CONNECTED provider. The transport is faked, not the provider: the real OpenAIProvider builds
// the real request from SCOUT's real prompt — only the socket is replaced.
const configured = (answer) => ({
  configService: {
    async resolve() {
      return {
        configured: true,
        provider: 'openai',
        source: 'company',
        reason: null,
        config: {
          provider: 'openai',
          maxTokens: 2000,
          temperature: 0,
          maxRetries: 0,
          timeoutMs: 5000,
          openai: { apiKey: 'sk-test', model: 'gpt-test', baseUrl: 'https://api.openai.com/v1' },
        },
      };
    },
    async status() {
      return { configured: true, provider: 'openai', model: 'gpt-test', reason: null };
    },
  },
  deps: {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: answer }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      }),
    }),
  },
});

async function seeded() {
  const { service, repo } = makeService();
  const source = await service.createSource(CONTEXT, {
    name: 'Acme Roofing Manual',
    type: 'MANUFACTURER_MANUAL',
  });
  await service.ingest(CONTEXT, source.id, { title: 'Roofing Manual', text: MANUAL });
  return { service, repo };
}

test('SCOUT RETRIEVES with no AI provider at all — retrieval is not a model', async () => {
  const { service } = await seeded();
  const scout = new ScoutAgent(service, { configService: unconfigured });

  const result = await scout.ask(CONTEXT, { question: 'What is the service life of the membrane?' });

  // No answer — and it says exactly why, and where to fix it.
  assert.equal(result.answer, null);
  assert.match(result.synthesis.reason, /Settings → AI Configuration/);

  // But the useful half is there: the passages from the user's OWN documents, cited.
  assert.ok(result.citations.length > 0, 'the evidence is returned even with no model');
  assert.match(result.citations[0].excerpt, /service life of 20 years/);
  assert.equal(result.citations[0].documentTitle, 'Roofing Manual');
  assert.equal(result.grounded, true);
});

test('SCOUT does not answer when it retrieved NOTHING — an ungrounded answer is worse than none', async () => {
  const { service } = await seeded();
  const scout = new ScoutAgent(service, configured('The elevator lasts 40 years.'));

  const result = await scout.ask(CONTEXT, { question: 'zzzzz nonexistent topic qqqq' });

  // The model is CONFIGURED and would happily answer from its training data. It is never asked:
  // there is no evidence to ground an answer in, and a confident sentence about a building code
  // that came from nowhere is precisely the failure mode this platform cannot have.
  assert.equal(result.answer, null);
  assert.equal(result.grounded, false);
  assert.equal(result.synthesis.ran, false);
  assert.match(result.synthesis.reason, /Nothing in the knowledge repository matches/i);
});

test('with a provider connected, SCOUT answers — grounded in the retrieved passages, and cites them', async () => {
  const { service } = await seeded();
  const scout = new ScoutAgent(service, configured('The membrane has a 20-year service life [1].'));

  const result = await scout.ask(CONTEXT, { question: 'membrane service life' });

  assert.match(result.answer, /20-year service life/);
  assert.equal(result.grounded, true);
  assert.equal(result.synthesis.ran, true);
  assert.equal(result.synthesis.provider, 'openai');
  assert.ok(result.citations.length > 0, 'and the answer travels with the evidence behind it');
});

test('a URL knowledge source is fetched, indexed, and GROUNDS an AI answer (Task 4)', async () => {
  // Task 4: the AI response must use uploaded documents, imported regulations AND URL sources.
  // Here the URL source is added, the page is fetched server-side (stubbed transport), indexed
  // into the same repository, and its content is what SCOUT's answer is grounded in and cites.
  const { service } = makeService();
  const source = await service.createSource(CONTEXT, { name: 'BC Building Code (web)', type: 'URL' });

  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    url: 'https://codes.gov.example/part9/roofing',
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html' : null) },
    arrayBuffer: async () =>
      Buffer.from(
        '<title>Part 9 — Roofing</title><h1>Roofing</h1>' +
          '<p>Sloped roof underlay must lap 100 mm at horizontal joints.</p>',
        'utf8'
      ),
  });
  let doc;
  try {
    doc = await service.ingest(CONTEXT, source.id, { title: 'Part 9 — Roofing', url: 'https://codes.gov.example/part9/roofing' });
  } finally {
    globalThis.fetch = realFetch;
  }

  assert.equal(doc.status, 'INDEXED');
  assert.ok(doc.chunks > 0, 'the fetched page produced retrievable passages');

  const scout = new ScoutAgent(service, configured('Underlay must lap 100 mm at horizontal joints [1].'));
  const result = await scout.ask(CONTEXT, { question: 'roof underlay lap requirement' });

  assert.equal(result.grounded, true);
  assert.match(result.answer, /100 mm/);
  assert.ok(
    result.citations.some((c) => c.sourceType === 'URL'),
    'the answer is grounded in — and cites — the URL knowledge source'
  );
});

test('a knowledge source is ARCHIVED, not deleted — hidden and un-retrieved, then restorable (Task 9)', async () => {
  const { service, repo } = await seeded();
  const [source] = await service.listSources(CONTEXT);

  // Archive: the row and its documents survive; it leaves the live list and stops being retrieved.
  await service.archiveSource(CONTEXT, source.id);
  assert.ok(repo.sources.get(source.id), 'the source row is NOT physically deleted');
  assert.ok(repo.documents.size > 0, 'its documents are preserved');

  assert.equal((await service.listSources(CONTEXT)).length, 0, 'gone from the live list');
  assert.equal((await service.listSources(CONTEXT, { archived: true })).length, 1, 'present in the archive');
  const hits = await service.search(CONTEXT, { query: 'membrane service life' });
  assert.equal(hits.length, 0, 'an archived source is not retrieved by SCOUT');

  // Restore: everything comes back intact.
  await service.restoreSource(CONTEXT, source.id);
  assert.equal((await service.listSources(CONTEXT)).length, 1, 'back in the live list');
  assert.ok((await service.search(CONTEXT, { query: 'membrane service life' })).length > 0, 'and retrievable again');
});

test('SCOUT reports its own capability honestly', async () => {
  const { service } = await seeded();

  const dark = await new ScoutAgent(service, { configService: unconfigured }).status(CONTEXT);
  assert.equal(dark.retrieval.available, true, 'retrieval always works');
  assert.equal(dark.synthesis.available, false, 'synthesis does not, and says so');
  assert.equal(dark.embeddings.enabled, false, 'and semantic search is honestly reported as OFF');
  assert.ok(dark.repository.chunks > 0);

  const lit = await new ScoutAgent(service, configured('ok')).status(CONTEXT);
  assert.equal(lit.synthesis.available, true);
  assert.equal(lit.synthesis.provider, 'openai');
});

test('a module gets a project’s knowledge from ONE service — the legend is read, not copied', async () => {
  const { service, repo } = await seeded();

  const context = await service.projectContext(CONTEXT, 'project-1');

  // The curated legend, from its single authoritative home (project_knowledge).
  assert.deepEqual(context.knowledge.legend, [{ abbreviation: 'B', meaning: 'Balcony' }]);
  // Alongside the retrievable sources the project can see.
  assert.ok(context.sources.length > 0);
  // And it was NOT duplicated into the document store on the way past.
  assert.ok(
    ![...repo.documents.values()].some((d) => d.title.includes('Balcony')),
    'the legend is not copied into knowledge_documents'
  );
});

test('the content hash is what makes ingestion idempotent', () => {
  assert.equal(checksumOf('same bytes'), checksumOf('same bytes'));
  assert.notEqual(checksumOf('same bytes'), checksumOf('other bytes'));
});

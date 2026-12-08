// ASC 3D Takeoff — Knowledge / SCOUT module barrel + Express wiring helper.
//
// `mountKnowledge(app)` attaches the knowledge router. Self-contained (authenticate +
// resolveTenant + per-route roles + its own error handler); needs `express.json()` upstream.
//
// The subsystem in one paragraph: a CENTRAL KNOWLEDGE REPOSITORY that every module reads and no
// module owns. Sources (PDFs, manufacturer manuals, product specifications, building codes,
// previous projects, inspection reports, asset libraries, and future APIs) are ingested once,
// extracted to text, chunked into retrievable passages, and indexed. SCOUT retrieves cited
// passages for any question — with no AI provider at all, because retrieval is Postgres full-text
// — and, when a provider IS connected, grounds a written answer in exactly those passages and
// nothing else. Takeoff queries this service for its project knowledge; JANUS will query the same
// one. Knowledge is never duplicated into a module.

import { knowledgeRouter } from '../routes/knowledge.routes.js';

export function mountKnowledge(app, { basePath = '/knowledge' } = {}) {
  app.use(basePath, knowledgeRouter);
  return app;
}

export { knowledgeRouter } from '../routes/knowledge.routes.js';
export { knowledgeController } from './knowledge.controller.js';
export { knowledgeService, KnowledgeService, SOURCE_TYPES } from '../services/KnowledgeService.js';
export { scoutAgent, ScoutAgent } from '../services/ScoutAgent.js';
export { knowledgeRepository, KnowledgeRepository } from '../repositories/KnowledgeRepository.js';
export { chunkText, splitSentences, isHeading } from './chunker.js';
export { extract, fetchAndExtractUrl, checksumOf, SUPPORTED_MIMES, ExtractionError } from './extractors.js';
export { EmbeddingProvider, resolveEmbeddingProvider } from './EmbeddingProvider.js';

export default mountKnowledge;

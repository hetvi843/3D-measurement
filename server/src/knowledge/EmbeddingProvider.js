// ASC 3D Takeoff — the embedding interface (reserved, not implemented).
//
// This file is here so that turning on semantic search later is a CHANGE OF ONE METHOD, not a
// redesign. It is deliberately an interface with no implementations, and the codebase is honest
// about that: nothing calls it, `knowledge_chunks.embedding` is null everywhere, and the UI does
// not offer a "semantic search" toggle that secretly runs a keyword query.
//
// WHAT IS ALREADY IN PLACE, so that this is a small change and not a big one:
//
//   • `knowledge_chunks.embedding` (JSONB) and `.embeddingModel` exist and are migrated. Adding
//     vectors is a BACKFILL over existing rows, not a migration of live data.
//   • Chunking is model-free and deterministic, so the chunks that exist today are exactly the
//     chunks that will be embedded — no re-ingestion of anyone's document library.
//   • Retrieval is behind ONE method (KnowledgeRepository.search). Hybrid ranking (full-text for
//     precision, vectors for recall, blended with RRF) replaces its body and nothing else.
//   • The provider abstraction is the same shape as the LLM one, so an embedding model is chosen
//     in Settings → AI Configuration exactly as a chat model is, and is never hardcoded.
//
// WHAT IS NOT DONE, and must not be pretended otherwise: no vector column type (pgvector is not
// provisioned), no embedding calls, no ANN index. Search today is Postgres full-text, which is
// real retrieval — stemming, ranking, phrase queries — and is honestly described as such
// everywhere it is surfaced.

/**
 * The interface an embedding provider implements. One method, deliberately: batching text into
 * vectors is the entire job, and every vendor's API is that shape.
 */
export class EmbeddingProvider {
  constructor(name, config, { fetchImpl } = {}) {
    this.name = name;
    this.config = config;
    this.fetchImpl = fetchImpl || globalThis.fetch;
  }

  /** True when this provider has everything it needs to make a real call. */
  // eslint-disable-next-line class-methods-use-this
  isConfigured() {
    return false;
  }

  /** The embedding model this provider will call. Never a literal in provider code. */
  // eslint-disable-next-line class-methods-use-this
  get model() {
    return '';
  }

  /** The dimensionality of the vectors it returns — needed to size the index. */
  // eslint-disable-next-line class-methods-use-this
  get dimensions() {
    return 0;
  }

  /**
   * @param {string[]} _texts
   * @returns {Promise<number[][]>} one vector per input, in order
   */
  // eslint-disable-next-line class-methods-use-this, no-unused-vars
  async embed(_texts) {
    throw new Error('No embedding provider is configured. Semantic search is not enabled.');
  }
}

/**
 * There is no embedding provider yet, and this says so rather than returning a fake one that
 * emits random vectors (which would silently degrade retrieval to noise while looking like it
 * worked — the exact class of failure this codebase has just finished removing).
 *
 * @returns {{ provider: null, enabled: false, reason: string }}
 */
export function resolveEmbeddingProvider() {
  return {
    provider: null,
    enabled: false,
    reason:
      'Semantic search is not enabled. Knowledge is retrieved with Postgres full-text search ' +
      '(stemming + relevance ranking), which needs no model and no API key.',
  };
}

export default EmbeddingProvider;

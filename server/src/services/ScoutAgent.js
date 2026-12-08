// ASC 3D Takeoff — SCOUT.
//
// The agent that sits between the platform's modules and its knowledge:
//
//     Multiple Knowledge Sources → SCOUT → Central Knowledge Repository
//                                    ↓
//        Takeoff · JANUS · Assessments · Reserve Funds · Reports
//
// SCOUT does two things, and the difference between them is the whole design:
//
//   RETRIEVE   find the passages that bear on a question, and cite them. Needs no AI provider,
//              costs nothing, and is verifiable — every claim points at a document a person can
//              open. This ALWAYS works.
//
//   SYNTHESISE read those passages and answer the question in prose, grounded in them. Needs a
//              connected LLM. When none is connected, SCOUT returns the retrieved passages and
//              says plainly that it cannot write an answer — it does not compose one out of the
//              snippets and present it as reasoning.
//
// GROUNDING IS ENFORCED, not requested. The prompt is built from the retrieved passages only, the
// model is instructed to answer from them alone and to say so when they do not contain the
// answer, and every answer carries the citations it was built from. A question with no retrieval
// hits does not reach the model at all: there is nothing to ground an answer in, and an ungrounded
// answer about a building code is worse than no answer.
//
// The provider is whatever Settings → AI Configuration resolves to. SCOUT names no vendor, and
// no model id appears in this file.

import { knowledgeService } from './KnowledgeService.js';
import { aiConfigService } from './AiConfigService.js';
import { resolveProvider } from '../ai/providers/registry.js';
import { resolveEmbeddingProvider } from '../knowledge/EmbeddingProvider.js';

// How many passages to ground an answer in. Enough to cover a question that spans two documents;
// few enough that they all fit in a prompt with room for the question.
const DEFAULT_PASSAGES = 6;

const SYSTEM = [
  'You are SCOUT, the knowledge assistant of a building-assessment platform.',
  'You answer ONLY from the passages provided. They are the entire body of evidence you have.',
  'If the passages do not contain the answer, say exactly that — do not reason from general',
  'knowledge, and never guess at a figure, a code clause, or a service life.',
  'Cite the passages you used by their number, like [1] or [2][3].',
  'Be concise and specific. A quantity surveyor is reading this to make a decision about money.',
].join(' ');

export class ScoutAgent {
  constructor(knowledge = knowledgeService, { configService = aiConfigService, deps = {} } = {}) {
    this.knowledge = knowledge;
    this.configService = configService;
    this.deps = deps;
  }

  /** What SCOUT can currently do. Rendered directly as the UI's capability banner. */
  async status(context) {
    const [ai, stats] = await Promise.all([
      this.configService.status(context),
      this.knowledge.stats(context),
    ]);
    const embeddings = resolveEmbeddingProvider();

    return {
      // Retrieval is always available: it is Postgres, not a model.
      retrieval: { available: true, engine: 'postgres-fulltext' },
      // Synthesis is available only when a provider is connected — and says why when it is not.
      synthesis: {
        available: ai.configured,
        provider: ai.provider,
        model: ai.model,
        reason: ai.configured ? null : ai.reason,
      },
      embeddings: { enabled: embeddings.enabled, reason: embeddings.reason },
      repository: stats,
    };
  }

  /**
   * Ask SCOUT a question.
   *
   * @returns {{ answer: string|null, grounded: boolean, citations: Array, synthesis: object }}
   *   `answer` is null when no provider is connected. The citations are returned either way —
   *   which is the useful half, and the half that can be checked.
   */
  async ask(context, { question, projectId = null, sourceIds = null, types = null, limit = DEFAULT_PASSAGES }) {
    const passages = await this.knowledge.search(context, {
      query: question,
      projectId,
      sourceIds,
      types,
      limit,
    });

    const citations = passages.map((passage, index) => ({
      n: index + 1,
      chunkId: passage.chunkId,
      documentId: passage.documentId,
      documentTitle: passage.documentTitle,
      sourceName: passage.sourceName,
      sourceType: passage.sourceType,
      excerpt: passage.text.slice(0, 400),
      score: passage.score,
    }));

    // NOTHING RETRIEVED. There is no evidence, so there is no answer — and SCOUT does not go and
    // invent one from the model's own training data, which is precisely what a user would then
    // trust as if it had come from their document library.
    if (passages.length === 0) {
      return {
        answer: null,
        grounded: false,
        citations: [],
        synthesis: {
          ran: false,
          reason:
            'Nothing in the knowledge repository matches that question. Add the relevant manual, ' +
            'specification or report as a knowledge source, and ask again.',
        },
      };
    }

    const resolved = await this.configService.resolve(context);
    if (!resolved.configured) {
      // The honest half-answer, which is genuinely useful: here are the passages that bear on your
      // question, from your own documents. It is simply not written up in prose.
      return {
        answer: null,
        grounded: true,
        citations,
        synthesis: { ran: false, reason: resolved.reason },
      };
    }

    const { provider } = resolveProvider(resolved.config, this.deps);
    const response = await provider.complete({
      system: SYSTEM,
      prompt: buildPrompt(question, passages),
      json: false,
      maxTokens: Math.min(resolved.config.maxTokens ?? 2000, 2000),
      temperature: resolved.config.temperature ?? 0,
    });

    return {
      answer: String(response.text || '').trim(),
      grounded: true,
      citations,
      synthesis: {
        ran: true,
        provider: provider.name,
        model: provider.model,
        usage: response.usage,
        durationMs: response.durationMs,
      },
    };
  }
}

/**
 * The prompt: the question, and the evidence. Nothing else.
 *
 * The passages are numbered so the model can cite them, and each carries its document title — a
 * clause from "BC Building Code 2024" and the same words from "Acme Roofing Warranty" are not
 * interchangeable, and the model must be able to tell the user which one it read.
 */
function buildPrompt(question, passages) {
  const evidence = passages
    .map(
      (passage, index) =>
        `[${index + 1}] ${passage.documentTitle} — ${passage.sourceName} (${passage.sourceType})\n${passage.text}`
    )
    .join('\n\n');

  return [
    `QUESTION\n${question}`,
    `PASSAGES\n${evidence}`,
    'Answer the question using only the passages above, citing them by number. If they do not ' +
      'contain the answer, say so plainly and name what document would be needed.',
  ].join('\n\n');
}

export const scoutAgent = new ScoutAgent();
export default scoutAgent;

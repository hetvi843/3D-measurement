// ASC 3D Takeoff — KnowledgeService: the platform's Central Knowledge Repository.
//
//     Multiple Knowledge Sources
//              ↓
//          SCOUT Agent            (ScoutAgent.js — retrieval + provider-agnostic synthesis)
//              ↓
//     Central Knowledge Repository (THIS FILE — the single source of truth)
//              ↓
//     Takeoff → JANUS → Assessments → Reserve Funds → Reports
//
// THE ARCHITECTURAL RULE THIS FILE EXISTS TO ENFORCE: knowledge is not owned by a module. Takeoff
// does not have "its" knowledge and JANUS will not have "its" knowledge — there is ONE repository,
// and a module ASKS it. Concretely:
//
//   • Takeoff asks `projectContext()` for the legend and rules it classifies with. It no longer
//     reaches into ProjectKnowledge itself.
//   • JANUS, when it arrives, calls `search()` and `projectContext()`. It adds no tables.
//   • A manufacturer manual uploaded once is visible to Takeoff, Assessments and Reserve Funds
//     without being copied anywhere.
//
// NOT DUPLICATING KNOWLEDGE, precisely. A project's legend already lives in `project_knowledge`
// (it is small, structured, hand-curated, and the AI classifier reads it on every run). This
// service does NOT copy it into knowledge_documents. It EXPOSES it — `projectContext()` reads the
// authoritative row through the existing ProjectKnowledgeService and presents it as one facet of
// the project's knowledge, beside the retrievable documents. One fact, one home, many readers.
//
// It is deliberately model-free. Ingesting, indexing and searching all work with no AI provider
// connected at all; SCOUT's *synthesis* step needs one, and says so when it has none.

import { knowledgeRepository } from '../repositories/KnowledgeRepository.js';
import { projectKnowledgeService } from './ProjectKnowledgeService.js';
import { extract, fetchAndExtractUrl, checksumOf, ExtractionError, SUPPORTED_MIMES } from '../knowledge/extractors.js';
import { chunkText, estimateTokens } from '../knowledge/chunker.js';
import { saveDataUrl, removeKey, readJson } from '../lib/fileStorage.js';
import { NotFoundError, BadRequestError, ConflictError } from '../lib/AppError.js';

// Every source type the platform accepts. The client's list, verbatim, plus the ones the platform
// already produces itself. Adding a type is a schema enum change and a line here — no new module.
export const SOURCE_TYPES = [
  'PDF',
  'DOCUMENT',
  'MANUFACTURER_MANUAL',
  'PRODUCT_SPEC',
  'BUILDING_CODE',
  'INSPECTION_REPORT',
  'ASSET_LIBRARY',
  'PREVIOUS_PROJECT',
  'PROJECT_KNOWLEDGE',
  'API',
  'URL',
  'NOTE',
];

export class KnowledgeService {
  constructor(repo = knowledgeRepository, projectKnowledge = projectKnowledgeService) {
    this.repo = repo;
    this.projectKnowledge = projectKnowledge;
  }

  // --- sources --------------------------------------------------------------

  async listSources(context, filters = {}) {
    const sources = await this.repo.listSources(context, filters);
    return sources.map(toSourceApi);
  }

  async createSource(context, dto) {
    if (!SOURCE_TYPES.includes(dto.type)) {
      throw new BadRequestError(`"${dto.type}" is not a knowledge source type`, {
        code: 'KNOWLEDGE_TYPE_UNKNOWN',
        details: { supported: SOURCE_TYPES },
      });
    }

    const source = await this.repo.createSource(context, {
      name: dto.name,
      type: dto.type,
      description: dto.description ?? null,
      uri: dto.uri ?? null,
      projectId: dto.projectId ?? null,
      config: dto.config ?? null,
      enabled: dto.enabled ?? true,
      createdById: context.userId ?? null,
    });
    return toSourceApi(source);
  }

  async updateSource(context, sourceId, dto) {
    const source = await this.repo.updateSource(context, sourceId, prune({
      name: dto.name,
      description: dto.description,
      uri: dto.uri,
      config: dto.config,
      enabled: dto.enabled,
    }));
    if (!source) throw new NotFoundError('Knowledge source not found', 'KNOWLEDGE_SOURCE_NOT_FOUND');
    return toSourceApi(source);
  }

  /**
   * ARCHIVE a source — never physically delete it (the client's rule: "don't ever delete it").
   * Its documents, passages and original files are preserved; it just leaves every normal view and
   * stops being retrieved, until it is restored.
   */
  async archiveSource(context, sourceId) {
    const source = await this.repo.archiveSource(context, sourceId);
    if (!source) throw new NotFoundError('Knowledge source not found', 'KNOWLEDGE_SOURCE_NOT_FOUND');
    return toSourceApi(source);
  }

  /** Restore an archived source, with everything it had. */
  async restoreSource(context, sourceId) {
    const source = await this.repo.restoreSource(context, sourceId);
    if (!source) throw new NotFoundError('Archived knowledge source not found', 'KNOWLEDGE_SOURCE_NOT_FOUND');
    return toSourceApi(source);
  }

  // --- documents (ingestion) ------------------------------------------------

  async listDocuments(context, filters = {}) {
    const documents = await this.repo.listDocuments(context, filters);
    return documents.map(toDocumentApi);
  }

  /**
   * Ingest one document into a source: extract → chunk → index, in one transaction.
   *
   * Idempotent by CONTENT: the same bytes ingested twice is the same document, once. That is how
   * "do not duplicate knowledge" is enforced mechanically — a user who uploads the 2024 plumbing
   * code twice has one copy of it, not two entries that both match every search and disagree
   * about nothing.
   *
   * An unreadable document is stored as FAILED, WITH ITS REASON. It is not silently skipped (the
   * user would never learn their manual contributed nothing) and it is not fabricated around.
   */
  async ingest(context, sourceId, dto) {
    const source = await this.repo.getSource(context, sourceId);
    if (!source) throw new NotFoundError('Knowledge source not found', 'KNOWLEDGE_SOURCE_NOT_FOUND');

    // One of three inputs: a FILE (`content`, a manual/spec/report), typed TEXT (`text`, a note or
    // pasted standard), or a URL (`url`, a web page or hosted document we fetch and read here).
    let buffer = null;
    let mime = dto.mime ?? null;
    let contentKey = null;
    let uri = dto.uri ?? null;
    const isUrl = typeof dto.url === 'string' && dto.url.trim() !== '';

    if (dto.content) {
      const parsed = parseDataUrl(dto.content);
      if (!parsed) throw new BadRequestError('Expected a base64 data URL', { code: 'KNOWLEDGE_CONTENT_INVALID' });
      buffer = parsed.buffer;
      mime = parsed.mime;
    } else if (typeof dto.text === 'string' && dto.text.trim() !== '') {
      buffer = Buffer.from(dto.text, 'utf8');
      mime = mime || 'text/plain';
    } else if (isUrl) {
      // The URL Knowledge Source: fetch server-side (guarded against SSRF) and read the page.
      mime = mime || 'text/html';
    } else {
      throw new BadRequestError('A document needs `content` (a file), `text`, or a `url`', {
        code: 'KNOWLEDGE_CONTENT_MISSING',
      });
    }

    let text = '';
    let metadata = {};
    let status = 'INDEXED';
    let statusError = null;

    try {
      if (isUrl) {
        const fetched = await fetchAndExtractUrl(dto.url.trim());
        text = fetched.text;
        metadata = fetched.metadata;
        mime = fetched.mime;
        uri = fetched.uri;
      } else {
        const extracted = await extract(buffer, mime);
        text = extracted.text;
        metadata = extracted.metadata;
      }
    } catch (error) {
      if (!(error instanceof ExtractionError)) throw error;
      status = 'FAILED';
      statusError = error.message;
    }

    // On a failure there is no text to hash; fall back to something stable-per-attempt so a failed
    // ingest is still recorded (and a URL that fails identically twice does not duplicate).
    const failedKey = uri || `${dto.title}:${buffer?.length ?? 0}`;
    const checksum = checksumOf(status === 'INDEXED' ? text : failedKey);
    const existing = await this.repo.findDocumentByChecksum(context, sourceId, checksum);
    if (existing) {
      throw new ConflictError('This document is already in the knowledge repository.', {
        code: 'KNOWLEDGE_DOCUMENT_DUPLICATE',
        details: { documentId: existing.id, title: existing.title },
      });
    }

    // Keep the original alongside the extracted text: the text is what search reads, the original
    // is what a person opens when they want to check the extraction against the real thing.
    if (dto.content && dto.keepOriginal !== false) {
      try {
        contentKey = (await saveDataUrl(dto.content)).key;
      } catch {
        contentKey = null; // a source we cannot keep is not a reason to lose the knowledge in it
      }
    }

    const chunks = status === 'INDEXED' ? chunkText(text) : [];

    const document = await this.repo.saveDocument(context, {
      document: {
        sourceId,
        projectId: source.projectId ?? dto.projectId ?? null,
        title: dto.title,
        mime,
        uri,
        contentKey,
        text: status === 'INDEXED' ? text : null,
        checksum,
        metadata,
        tokens: estimateTokens(text),
        status,
        statusError,
        createdById: context.userId ?? null,
      },
      chunks: chunks.map((chunk) => ({
        ordinal: chunk.ordinal,
        text: chunk.text,
        tokens: chunk.tokens,
        locator: chunk.locator,
      })),
    });

    await this.repo.updateSource(context, sourceId, {
      syncStatus: status === 'INDEXED' ? 'SYNCED' : 'FAILED',
      lastSyncedAt: new Date(),
      syncError: statusError,
    });
    await this.repo.refreshCounts(context, sourceId);

    return { ...toDocumentApi(document), chunks: chunks.length };
  }

  async deleteDocument(context, documentId) {
    const doc = await this.repo.deleteDocument(context, documentId);
    if (!doc) throw new NotFoundError('Document not found', 'KNOWLEDGE_DOCUMENT_NOT_FOUND');
    await removeKey(doc.contentKey);
    await this.repo.refreshCounts(context, doc.sourceId);
    return { id: documentId, deleted: true };
  }

  // --- retrieval (the interface every module uses) --------------------------

  /**
   * Search the repository.
   *
   * THE public read interface. Takeoff uses it; JANUS will use it; a Reserve Fund forecast that
   * wants the manufacturer's stated service life for a roof membrane will use it. It returns
   * CITED passages — never a synthesised answer, because a citation can be checked and a summary
   * cannot.
   */
  async search(context, { query, projectId = null, sourceIds = null, types = null, limit = 8 }) {
    const trimmed = String(query || '').trim();
    if (trimmed === '') {
      throw new BadRequestError('A search needs a query', { code: 'KNOWLEDGE_QUERY_EMPTY' });
    }

    const rows = await this.repo.search(context, {
      query: trimmed,
      projectId,
      sourceIds,
      types,
      limit: Math.min(Math.max(limit, 1), 50),
    });

    return rows.map((row) => ({
      chunkId: row.id,
      documentId: row.documentId,
      sourceId: row.sourceId,
      documentTitle: row.documentTitle,
      sourceName: row.sourceName,
      sourceType: row.sourceType,
      text: row.text,
      locator: row.locator,
      // Postgres' ts_rank_cd is unbounded; normalized here purely so the UI can render a bar.
      // It is a RELEVANCE score and nothing more — it is not a confidence, and it never claims to
      // be one.
      score: Number(row.score),
    }));
  }

  /**
   * Everything a MODULE needs to know about one project, from the one repository.
   *
   * This is what Takeoff's classifier consumes. The legend and rules come from the authoritative
   * `project_knowledge` row (read, not copied — see the note at the top of this file); the
   * `sources` are the retrievable documents that project can see. One call, one truth.
   */
  async projectContext(context, projectId) {
    const [knowledge, sources, stats] = await Promise.all([
      this.projectKnowledge.get(context, projectId),
      this.repo.listSources(context, { projectId }),
      this.repo.stats(context, { projectId }),
    ]);

    return {
      // The project's curated memory: its legend and its rules. The single authoritative copy.
      knowledge,
      // The documents it can retrieve from: its own, plus everything company-wide.
      sources: sources.map(toSourceApi),
      stats,
    };
  }

  // --- the project's curated memory (its legend and rules) ------------------
  //
  // These two delegate to ProjectKnowledgeService, which owns the `project_knowledge` row. They
  // exist so that a MODULE never has to know that: Takeoff asks the Knowledge Service for the
  // project's knowledge, exactly as JANUS will, and the Knowledge Service decides where that
  // knowledge actually lives. Delegation, not duplication — there is still exactly one row, one
  // writer, and one truth.

  /** The project's legend + rules. What Takeoff's classifier reads on every analysis. */
  get(context, projectId) {
    return this.projectKnowledge.get(context, projectId);
  }

  /** Replace them (the Legend Editor, and the learning loop). */
  update(context, projectId, knowledge) {
    return this.projectKnowledge.update(context, projectId, knowledge);
  }

  /** Read a document's original bytes back (for a "view the source" link). */
  async readOriginal(context, documentId) {
    const doc = await this.repo.getDocument(context, documentId);
    if (!doc) throw new NotFoundError('Document not found', 'KNOWLEDGE_DOCUMENT_NOT_FOUND');
    return doc;
  }

  async stats(context, filters = {}) {
    return this.repo.stats(context, filters);
  }
}

// --- serializers ------------------------------------------------------------

function toSourceApi(source) {
  if (!source) return null;
  return {
    id: source.id,
    name: source.name,
    type: source.type,
    description: source.description,
    uri: source.uri,
    projectId: source.projectId,
    // COMPANY-wide, or scoped to one project. The distinction the whole "shared intelligence"
    // idea rests on, so it is explicit in the payload rather than inferred from a null.
    scope: source.projectId ? 'PROJECT' : 'COMPANY',
    enabled: source.enabled,
    archived: Boolean(source.deletedAt),
    deletedAt: source.deletedAt ?? null,
    syncStatus: source.syncStatus,
    lastSyncedAt: source.lastSyncedAt,
    syncError: source.syncError,
    documentCount: source.documentCount,
    chunkCount: source.chunkCount,
    createdAt: source.createdAt,
  };
}

function toDocumentApi(document) {
  if (!document) return null;
  return {
    id: document.id,
    sourceId: document.sourceId,
    projectId: document.projectId,
    title: document.title,
    mime: document.mime,
    uri: document.uri,
    checksum: document.checksum,
    metadata: document.metadata,
    tokens: document.tokens,
    status: document.status,
    // Why an unreadable document is unreadable. Visible in the UI until someone acts on it — a
    // document that contributes nothing to every search must never look healthy.
    statusError: document.statusError,
    hasOriginal: Boolean(document.contentKey),
    createdAt: document.createdAt,
  };
}

function parseDataUrl(value) {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(String(value));
  if (!match) return null;
  return {
    mime: match[1].toLowerCase(),
    buffer: match[2]
      ? Buffer.from(match[3], 'base64')
      : Buffer.from(decodeURIComponent(match[3]), 'utf8'),
  };
}

const prune = (data) => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));

export { SUPPORTED_MIMES, readJson };
export const knowledgeService = new KnowledgeService();
export default knowledgeService;

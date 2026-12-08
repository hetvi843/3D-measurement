// ASC 3D Takeoff — KnowledgeRepository.
//
// Tenant-scoped persistence for the central Knowledge repository (SCOUT). Same two-layer isolation
// as every other repository here: companyId injected by the scoped Prisma client, AND enforced by
// Postgres RLS.
//
// ONE EXCEPTION, and it is deliberate: `search()` is raw SQL, because ranked full-text retrieval
// is not expressible through the Prisma query API. Raw SQL bypasses the APPLICATION-layer tenant
// filter (the client extension rewrites `args.where`, and there is no `where` to rewrite), so the
// tenant predicate is written into the statement EXPLICITLY, as a bound parameter, and the query
// still runs inside `scopedTransaction` — which means RLS is active on the connection as well.
// Two independent layers, exactly as before; neither of them is the one being trusted.

import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { Prisma } from '@prisma/client';

export class KnowledgeRepository {
  // --- sources --------------------------------------------------------------

  listSources(context, { projectId = null, type = null, includeCompanyWide = true, archived = false } = {}) {
    return scopedTransaction(context, (db) =>
      db.knowledgeSource.findMany({
        where: {
          // Archive, not delete: normal views show only live sources; `archived` shows the bin.
          deletedAt: archived ? { not: null } : null,
          ...(type ? { type } : {}),
          // A project sees its OWN sources plus the company-wide ones (the building codes, the
          // manufacturer manuals, the asset library). That union is the whole point of a central
          // repository — a project should not have to re-upload the plumbing code.
          ...(projectId
            ? includeCompanyWide
              ? { OR: [{ projectId }, { projectId: null }] }
              : { projectId }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }],
      })
    );
  }

  getSource(context, sourceId, { includeArchived = false } = {}) {
    return scopedTransaction(context, (db) =>
      db.knowledgeSource.findFirst({
        where: { id: sourceId, ...(includeArchived ? {} : { deletedAt: null }) },
      })
    );
  }

  createSource(context, data) {
    return scopedTransaction(context, (db) => db.knowledgeSource.create({ data }));
  }

  updateSource(context, sourceId, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.knowledgeSource.updateMany({ where: { id: sourceId }, data });
      if (count === 0) return null;
      return db.knowledgeSource.findFirst({ where: { id: sourceId } });
    });
  }

  /**
   * ARCHIVE a source (soft-delete). It is never physically removed — its documents, passages and
   * original files are preserved — and it simply disappears from every normal view and from
   * retrieval until restored. Returns the archived source, or null if it did not exist / was
   * already archived.
   */
  archiveSource(context, sourceId) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.knowledgeSource.updateMany({
        where: { id: sourceId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (count === 0) return null;
      return db.knowledgeSource.findFirst({ where: { id: sourceId } });
    });
  }

  /** Restore an archived source (clear deletedAt). Returns it, or null if not archived. */
  restoreSource(context, sourceId) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.knowledgeSource.updateMany({
        where: { id: sourceId, deletedAt: { not: null } },
        data: { deletedAt: null },
      });
      if (count === 0) return null;
      return db.knowledgeSource.findFirst({ where: { id: sourceId } });
    });
  }

  /** Recount a source's documents and chunks from the rows themselves — never incremented blind. */
  refreshCounts(context, sourceId) {
    return scopedTransaction(context, async (db) => {
      const [documentCount, chunkCount] = await Promise.all([
        db.knowledgeDocument.count({ where: { sourceId } }),
        db.knowledgeChunk.count({ where: { sourceId } }),
      ]);
      await db.knowledgeSource.updateMany({
        where: { id: sourceId },
        data: { documentCount, chunkCount },
      });
      return db.knowledgeSource.findFirst({ where: { id: sourceId } });
    });
  }

  // --- documents ------------------------------------------------------------

  listDocuments(context, { sourceId = null, projectId = null, take = 100 } = {}) {
    return scopedTransaction(context, (db) =>
      db.knowledgeDocument.findMany({
        where: {
          ...(sourceId ? { sourceId } : {}),
          ...(projectId ? { projectId } : {}),
          // Never list documents belonging to an archived source.
          source: { deletedAt: null },
        },
        orderBy: { createdAt: 'desc' },
        take,
        // The full text of every document is megabytes and nobody is reading it in a list.
        select: {
          id: true,
          sourceId: true,
          projectId: true,
          title: true,
          mime: true,
          uri: true,
          checksum: true,
          metadata: true,
          tokens: true,
          status: true,
          statusError: true,
          createdAt: true,
        },
      })
    );
  }

  getDocument(context, documentId) {
    return scopedTransaction(context, (db) => db.knowledgeDocument.findFirst({ where: { id: documentId } }));
  }

  findDocumentByChecksum(context, sourceId, checksum) {
    return scopedTransaction(context, (db) =>
      db.knowledgeDocument.findFirst({ where: { sourceId, checksum } })
    );
  }

  /**
   * Write a document AND its chunks in ONE transaction.
   *
   * A half-ingested document — indexed, but with no chunks — is invisible to search while looking
   * perfectly healthy in the list. That is the worst failure this module can have, so it is made
   * impossible rather than guarded against.
   */
  saveDocument(context, { document, chunks }) {
    return scopedTransaction(context, async (db) => {
      const created = await db.knowledgeDocument.create({ data: document });

      if (chunks.length > 0) {
        await db.knowledgeChunk.createMany({
          data: chunks.map((chunk) => ({
            ...chunk,
            documentId: created.id,
            sourceId: created.sourceId,
            projectId: created.projectId,
          })),
        });
      }

      return created;
    });
  }

  deleteDocument(context, documentId) {
    return scopedTransaction(context, async (db) => {
      const doc = await db.knowledgeDocument.findFirst({
        where: { id: documentId },
        select: { contentKey: true, sourceId: true },
      });
      if (!doc) return null;
      await db.knowledgeDocument.deleteMany({ where: { id: documentId } }); // chunks cascade
      return doc;
    });
  }

  // --- retrieval ------------------------------------------------------------

  /**
   * Ranked full-text search over the chunks this tenant can see.
   *
   * Postgres full-text: real stemming ("membranes" finds "membrane"), real ranking (ts_rank_cd,
   * which weights term density and proximity), no extension to install, no model to call, and no
   * per-query cost. It is what SCOUT ranks with until embeddings are provisioned — and the
   * `embedding` column already exists, so switching to (or blending in) vector similarity changes
   * this one method and no caller.
   *
   * `websearch_to_tsquery` is used rather than `plainto_tsquery` because it accepts what a person
   * actually types: quoted phrases, OR, and leading minus to exclude.
   */
  search(context, { query, projectId = null, sourceIds = null, types = null, limit = 8 }) {
    return scopedTransaction(context, async (db) => {
      // The tenant predicate, written out explicitly: raw SQL has no `where` for the scoped client
      // to rewrite, so it is bound here — and RLS on the connection enforces it a second time.
      const companyFilter = context.companyId
        ? Prisma.sql`AND c."companyId" = ${context.companyId}::uuid`
        : Prisma.empty; // an unscoped SUPER_ADMIN context, which RLS also lets through

      const projectFilter = projectId
        ? // A project search sees its own knowledge AND the company-wide knowledge.
          Prisma.sql`AND (c."projectId" = ${projectId}::uuid OR c."projectId" IS NULL)`
        : Prisma.empty;

      const sourceFilter =
        sourceIds?.length > 0
          ? Prisma.sql`AND c."sourceId" IN (${Prisma.join(sourceIds.map((id) => Prisma.sql`${id}::uuid`))})`
          : Prisma.empty;

      const typeFilter =
        types?.length > 0
          ? Prisma.sql`AND s."type"::text IN (${Prisma.join(types.map((t) => Prisma.sql`${t}`))})`
          : Prisma.empty;

      return db.$queryRaw`
        SELECT
          c."id",
          c."text",
          c."ordinal",
          c."locator",
          c."documentId",
          c."sourceId",
          d."title"  AS "documentTitle",
          s."name"   AS "sourceName",
          s."type"::text AS "sourceType",
          ts_rank_cd(to_tsvector('english', c."text"), websearch_to_tsquery('english', ${query})) AS "score"
        FROM "knowledge_chunks" c
        JOIN "knowledge_documents" d ON d."id" = c."documentId"
        JOIN "knowledge_sources"   s ON s."id" = c."sourceId"
        WHERE to_tsvector('english', c."text") @@ websearch_to_tsquery('english', ${query})
          AND s."enabled" = true
          AND s."deletedAt" IS NULL
          ${companyFilter}
          ${projectFilter}
          ${sourceFilter}
          ${typeFilter}
        ORDER BY "score" DESC, c."ordinal" ASC
        LIMIT ${limit}
      `;
    });
  }

  /** Totals for the SCOUT dashboard — counted, never estimated. */
  stats(context, { projectId = null } = {}) {
    return scopedTransaction(context, async (db) => {
      const scope = projectId ? { OR: [{ projectId }, { projectId: null }] } : {};
      // Archived sources (and their documents/passages) are excluded from the headline counts —
      // they are in the bin, not part of what the platform currently knows.
      const live = { source: { deletedAt: null } };
      const [sources, documents, chunks, failed] = await Promise.all([
        db.knowledgeSource.count({ where: { ...scope, deletedAt: null } }),
        db.knowledgeDocument.count({ where: { ...scope, ...live } }),
        db.knowledgeChunk.count({ where: { ...scope, ...live } }),
        db.knowledgeDocument.count({ where: { ...scope, ...live, status: 'FAILED' } }),
      ]);
      return { sources, documents, chunks, failed };
    });
  }
}

export const knowledgeRepository = new KnowledgeRepository();
export default knowledgeRepository;

// ASC 3D Takeoff — AiRepository.
//
// Tenant-scoped persistence for the AI subsystem: the project's knowledge document, analysis
// runs, and the proposals awaiting review. Like every repository here, every statement runs
// through `scopedTransaction` so it is enforced by BOTH app-layer companyId injection and
// Postgres RLS — companyId is never written in a query body, it is stamped automatically.
//
// The building ontology is deliberately NOT re-queried here: it is loaded through the existing
// AssetLookupRepository, so the AI classifies into exactly the same configured vocabulary the
// asset form and the measurement inspector use (TASK 12 — no duplicated lookup tables).

import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { assetLookupRepository } from './AssetLookupRepository.js';
import { LOOKUP_KINDS } from '../assetLookups/lookup.config.js';
import { withOverrides } from '../assetLookups/overrides.js';

const ORDER = [{ displayOrder: 'asc' }, { name: 'asc' }];

export class AiRepository {
  // --- project + drawing existence (tenant-visible) -------------------------

  findProject(context, projectId) {
    return scopedTransaction(context, (db) =>
      db.project.findFirst({ where: { id: projectId, deletedAt: null } })
    );
  }

  findDrawing(context, projectId, drawingId) {
    return scopedTransaction(context, (db) =>
      db.takeoffDrawing.findFirst({ where: { id: drawingId, projectId, deletedAt: null } })
    );
  }

  // --- the shared building ontology (reused, never duplicated) --------------

  /**
   * The tenant's configured ontology: global rows + their own, active ones only.
   *
   * Element types are read through the SAME override merge the Asset Configuration API uses, so
   * a company that renamed a shared element ("Door" → "Exterior Door") sees the AI classify into
   * its own vocabulary, and one it unpublished is not proposed for new measurements. Existing
   * proposals and classifications are untouched — they reference the element type by id.
   */
  async loadOntology(context) {
    const [categories, types, subtypes] = await Promise.all([
      assetLookupRepository.list(context, 'buildingCategory', { orderBy: ORDER }),
      assetLookupRepository
        .list(context, 'buildingElementType', { orderBy: ORDER })
        .then((rows) =>
          withOverrides(assetLookupRepository, context, LOOKUP_KINDS['building-elements'].overrides, rows)
        ),
      assetLookupRepository.list(context, 'buildingElementSubtype', { orderBy: ORDER }),
    ]);
    const active = (rows) => rows.filter((row) => row.active !== false);
    return {
      categories: active(categories),
      types: active(types),
      subtypes: active(subtypes),
    };
  }

  // --- project knowledge ----------------------------------------------------

  getKnowledge(context, projectId) {
    return scopedTransaction(context, (db) =>
      db.projectKnowledge.findFirst({ where: { projectId } })
    );
  }

  /**
   * Create-or-replace the knowledge document. `upsert` is not available on the scoped client
   * (tenantClient blocks the forms that can't be safely tenant-filtered), so this is an
   * explicit find → update-or-create INSIDE one transaction, which is also what makes the
   * version bump atomic.
   */
  saveKnowledge(context, projectId, content, userId = null) {
    return scopedTransaction(context, async (db) => {
      const existing = await db.projectKnowledge.findFirst({ where: { projectId } });

      if (existing) {
        const { count } = await db.projectKnowledge.updateMany({
          where: { id: existing.id },
          data: { content, version: existing.version + 1, updatedById: userId },
        });
        if (count === 0) return null;
        return db.projectKnowledge.findFirst({ where: { id: existing.id } });
      }

      return db.projectKnowledge.create({
        data: { projectId, content, version: 1, updatedById: userId },
      });
    });
  }

  // --- analysis runs --------------------------------------------------------

  createRun(context, data) {
    return scopedTransaction(context, (db) => db.aiAnalysisRun.create({ data }));
  }

  /** Persist the run's outcome AND its proposals in ONE transaction — a run is never half-saved. */
  completeRun(context, runId, { run, proposals }) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.aiAnalysisRun.updateMany({ where: { id: runId }, data: run });
      if (count === 0) return null;

      if (proposals?.length) {
        await db.aiProposal.createMany({ data: proposals });
      }

      return db.aiAnalysisRun.findFirst({
        where: { id: runId },
        include: { proposals: { orderBy: { confidence: 'desc' } } },
      });
    });
  }

  failRun(context, runId, message) {
    return scopedTransaction(context, (db) =>
      db.aiAnalysisRun.updateMany({
        where: { id: runId },
        data: { status: 'FAILED', error: String(message).slice(0, 1000) },
      })
    );
  }

  getRun(context, runId) {
    return scopedTransaction(context, (db) =>
      db.aiAnalysisRun.findFirst({
        where: { id: runId },
        include: { proposals: { orderBy: { confidence: 'desc' } } },
      })
    );
  }

  listRuns(context, { projectId, drawingId = null, take = 20 }) {
    return scopedTransaction(context, (db) =>
      db.aiAnalysisRun.findMany({
        where: { projectId, ...(drawingId ? { drawingId } : {}) },
        orderBy: { createdAt: 'desc' },
        take,
      })
    );
  }

  // --- proposals ------------------------------------------------------------

  listProposals(context, { projectId, drawingId = null, runId = null, status = null }) {
    return scopedTransaction(context, (db) =>
      db.aiProposal.findMany({
        where: {
          projectId,
          ...(drawingId ? { drawingId } : {}),
          ...(runId ? { runId } : {}),
          ...(status ? { status } : {}),
        },
        orderBy: [{ confidence: 'desc' }, { createdAt: 'asc' }],
      })
    );
  }

  getProposal(context, proposalId) {
    return scopedTransaction(context, (db) => db.aiProposal.findFirst({ where: { id: proposalId } }));
  }

  updateProposal(context, proposalId, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.aiProposal.updateMany({ where: { id: proposalId }, data });
      if (count === 0) return null;
      return db.aiProposal.findFirst({ where: { id: proposalId } });
    });
  }

  /** Bulk status change (the "approve all" / "reject all" sweep). Returns the updated rows. */
  updateProposals(context, ids, data) {
    return scopedTransaction(context, async (db) => {
      await db.aiProposal.updateMany({ where: { id: { in: ids } }, data });
      return db.aiProposal.findMany({ where: { id: { in: ids } } });
    });
  }

  /**
   * Retire the pending proposals of a page's earlier runs. Re-analysing a page must not leave
   * the previous run's stale suggestions in the review queue — but proposals the user already
   * APPROVED or REJECTED are their decisions, and are never touched.
   *
   * Resolved as two steps (find the page's runs, then update by runId) rather than one
   * relation-filtered updateMany: the tenant-scoped client injects its predicate into
   * `args.where`, and keeping that predicate on plain scalar columns is what guarantees the
   * tenant filter is applied to the rows being written, not to a joined table.
   */
  supersedePending(context, { projectId, drawingId = null, pageClientId = null }) {
    return scopedTransaction(context, async (db) => {
      const runs = await db.aiAnalysisRun.findMany({
        where: {
          projectId,
          ...(drawingId ? { drawingId } : {}),
          ...(pageClientId ? { pageClientId } : {}),
        },
        select: { id: true },
      });
      if (runs.length === 0) return { count: 0 };

      return db.aiProposal.updateMany({
        where: { projectId, status: 'PENDING', runId: { in: runs.map((run) => run.id) } },
        data: { status: 'SUPERSEDED' },
      });
    });
  }
}

export const aiRepository = new AiRepository();
export default aiRepository;

// ASC 3D Takeoff — ProjectRepository.
//
// Data access for the `projects` table, always tenant-scoped. Every method takes a
// TenantContext and runs through `scopedTransaction`, so each query is enforced TWICE:
// application-layer companyId injection (tenantClient) + database-layer RLS. companyId
// therefore never appears in the query bodies below — it is added automatically.
//
// Convention (enforced by tenantClient): tenant data uses the FILTER forms
// (findFirst / findMany / updateMany / deleteMany), never the unique-key forms
// (findUnique / update / delete), so the companyId predicate can always be injected.

import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { CrossTenantAccessError } from '../tenancy/tenant.errors.js';
import { assertSameTenant } from '../middleware/enforceTenantAccess.js';
import { PROJECT_SORT_FIELDS } from '../validators/project.dto.js';

export class ProjectRepository {
  /**
   * Build an injection-safe Prisma `orderBy`. The field is re-checked against the
   * whitelist (defence in depth — the DTO already enums it) and a stable `id` tiebreak
   * is appended so pagination never skips/repeats rows on ties.
   */
  #orderBy({ sortBy = 'name', sortOrder = 'asc' } = {}) {
    const field = PROJECT_SORT_FIELDS.includes(sortBy) ? sortBy : 'name';
    const dir = sortOrder === 'desc' ? 'desc' : 'asc';
    return [{ [field]: dir }, { id: 'asc' }];
  }

  /**
   * Build the Prisma `where` from list filters. companyId is injected by the scoped
   * client, so it is intentionally absent here.
   */
  #listWhere({ status, search, includeDeleted } = {}) {
    return {
      ...(includeDeleted ? {} : { deletedAt: null }),
      ...(status ? { status } : {}),
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
    };
  }

  /**
   * Paginated, filtered list of the tenant's projects. Runs the count and the page in
   * one transaction so totals and rows are consistent.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {{ status?, search?, includeDeleted?, page?, pageSize? }} [opts]
   * @returns {Promise<{ items: object[], total: number, page: number, pageSize: number }>}
   */
  async list(context, opts = {}) {
    const { page = 1, pageSize = 20 } = opts;
    const where = this.#listWhere(opts);
    const orderBy = this.#orderBy(opts);

    const { items, total } = await scopedTransaction(context, async (db) => {
      const [items, total] = await Promise.all([
        db.project.findMany({
          where,
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.project.count({ where }),
      ]);
      return { items, total };
    });

    return { items, total, page, pageSize };
  }

  /**
   * Gather the raw rows that feed a project's activity timeline, in ONE transaction.
   *
   * There is no dedicated audit-log table — the timeline is derived from the timestamps
   * already carried by the live entities. We pull the most recent rows from each source
   * (capped by `take` so a busy project can never return an unbounded payload); the
   * service turns them into sorted, typed events.
   *
   * Assessments, reserve-fund plans and reports hang off Buildings, which optionally roll
   * up to a Project (building.projectId), so we resolve the project's building ids first
   * and scope those three sources to them.
   *
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} projectId
   * @param {number} [take] max rows per source
   */
  getActivity(context, projectId, take = 40) {
    return scopedTransaction(context, async (db) => {
      const buildings = await db.building.findMany({
        where: { projectId, deletedAt: null },
        select: { id: true },
      });
      const buildingIds = buildings.map((b) => b.id);
      const buildingScope = buildingIds.length ? { buildingId: { in: buildingIds } } : null;

      const [
        drawings,
        deletedDrawings,
        rooms,
        measurements,
        assessments,
        reservePlans,
        reports,
      ] = await Promise.all([
        db.takeoffDrawing.findMany({
          where: { projectId, deletedAt: null },
          select: { id: true, name: true, pageCount: true, createdAt: true, updatedAt: true },
          orderBy: { createdAt: 'desc' },
          take,
        }),
        db.takeoffDrawing.findMany({
          where: { projectId, deletedAt: { not: null } },
          select: { id: true, name: true, deletedAt: true },
          orderBy: { deletedAt: 'desc' },
          take,
        }),
        db.takeoffRoom.findMany({
          where: { projectId, deletedAt: null },
          select: { id: true, name: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take,
        }),
        db.takeoffMeasurement.findMany({
          where: { projectId },
          select: { id: true, scope: true, createdAt: true, room: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
          take,
        }),
        buildingScope
          ? db.assessment.findMany({
              where: { ...buildingScope, deletedAt: null },
              select: { id: true, title: true, assessmentYear: true, createdAt: true },
              orderBy: { createdAt: 'desc' },
              take,
            })
          : Promise.resolve([]),
        buildingScope
          ? db.reserveFundPlan.findMany({
              where: { ...buildingScope, deletedAt: null },
              select: { id: true, name: true, createdAt: true, updatedAt: true },
              orderBy: { updatedAt: 'desc' },
              take,
            })
          : Promise.resolve([]),
        buildingScope
          ? db.assessmentReport.findMany({
              where: { ...buildingScope, deletedAt: null },
              select: {
                id: true,
                title: true,
                status: true,
                generatedAt: true,
                createdAt: true,
              },
              orderBy: { createdAt: 'desc' },
              take,
            })
          : Promise.resolve([]),
      ]);

      return {
        drawings,
        deletedDrawings,
        rooms,
        measurements,
        assessments,
        reservePlans,
        reports,
      };
    });
  }

  /**
   * One project by id, scoped to the tenant. Returns null if it does not exist OR
   * belongs to another tenant (indistinguishable on purpose).
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  getById(context, id) {
    return scopedTransaction(context, (db) =>
      db.project.findFirst({ where: { id, deletedAt: null } })
    );
  }

  /**
   * Create a project in the caller's tenant. companyId is stamped from the context by
   * the scoped client, overriding any value in `data`.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} data
   */
  create(context, data) {
    return scopedTransaction(context, (db) => db.project.create({ data }));
  }

  /**
   * Update a project, scoped to the tenant. Uses updateMany (so companyId can be
   * injected) then re-reads the row — both in one transaction. Returns the updated
   * project, or null if no in-tenant row matched.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} data
   */
  update(context, id, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.project.updateMany({
        where: { id, deletedAt: null },
        data,
      });
      if (count === 0) return null;
      return db.project.findFirst({ where: { id } });
    });
  }

  /**
   * Soft-delete a project (set deletedAt). Idempotent on already-deleted rows.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @returns {Promise<number>} rows affected (0 or 1)
   */
  async softDelete(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.project.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date() },
      })
    );
    return count;
  }

  /** Restore an archived project (clear deletedAt). Returns rows affected (0 or 1). */
  async restore(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.project.updateMany({
        where: { id, deletedAt: { not: null } },
        data: { deletedAt: null },
      })
    );
    return count;
  }

  /**
   * Whether a project name is already taken within the tenant. Optionally exclude one
   * id (for updates that keep the same name). Used to give a friendly 409 before hitting
   * the DB unique constraint (@@unique([companyId, name])).
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} name
   * @param {string} [excludeId]
   */
  async nameExists(context, name, excludeId) {
    const found = await scopedTransaction(context, (db) =>
      db.project.findFirst({
        where: {
          name,
          deletedAt: null,
          ...(excludeId ? { NOT: { id: excludeId } } : {}),
        },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  /**
   * Fetch by id and assert tenant ownership; throws CrossTenantAccessError if absent or
   * foreign. (Scoping already guarantees this — the assert is the auditable backstop.)
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async getByIdOrThrow(context, id) {
    const project = await this.getById(context, id);
    if (!project) throw new CrossTenantAccessError();
    assertSameTenant(context, project);
    return project;
  }
}

export const projectRepository = new ProjectRepository();
export default projectRepository;

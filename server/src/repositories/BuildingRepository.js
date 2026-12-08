// ASC 3D Takeoff — BuildingRepository.
//
// Data access for the `buildings` table, always tenant-scoped. Every method takes a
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
import { BUILDING_SORT_FIELDS } from '../validators/building.dto.js';

export class BuildingRepository {
  /**
   * Build an injection-safe Prisma `orderBy`. The field is re-checked against the
   * whitelist (defence in depth — the DTO already enums it) and a stable `id` tiebreak
   * is appended so pagination never skips/repeats rows on ties.
   */
  #orderBy({ sortBy = 'name', sortOrder = 'asc' } = {}) {
    const field = BUILDING_SORT_FIELDS.includes(sortBy) ? sortBy : 'name';
    const dir = sortOrder === 'desc' ? 'desc' : 'asc';
    return [{ [field]: dir }, { id: 'asc' }];
  }

  /**
   * Build the Prisma `where` from list filters. companyId is injected by the scoped
   * client, so it is intentionally absent here.
   */
  #listWhere({ status, projectId, search, includeDeleted } = {}) {
    return {
      ...(includeDeleted ? {} : { deletedAt: null }),
      ...(status ? { status } : {}),
      ...(projectId ? { projectId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { code: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  /**
   * Paginated, filtered list of the tenant's buildings. Runs the count and the page in
   * one transaction so totals and rows are consistent.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {{ status?, projectId?, search?, includeDeleted?, page?, pageSize? }} [opts]
   * @returns {Promise<{ items: object[], total: number, page: number, pageSize: number }>}
   */
  async list(context, opts = {}) {
    const { page = 1, pageSize = 20 } = opts;
    const where = this.#listWhere(opts);

    const orderBy = this.#orderBy(opts);

    const { items, total } = await scopedTransaction(context, async (db) => {
      const [items, total] = await Promise.all([
        db.building.findMany({
          where,
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
          // The owning project, so a selector can tell one project's "Main Building" from
          // another's (they are otherwise identical by name) and can hide buildings whose
          // project has been archived.
          include: { project: { select: { id: true, name: true, status: true } } },
        }),
        db.building.count({ where }),
      ]);
      return { items, total };
    });

    return { items, total, page, pageSize };
  }

  /**
   * One building by id, scoped to the tenant. Returns null if it does not exist OR
   * belongs to another tenant (indistinguishable on purpose).
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  getById(context, id) {
    return scopedTransaction(context, (db) =>
      db.building.findFirst({ where: { id, deletedAt: null } })
    );
  }

  /**
   * Create a building in the caller's tenant. companyId is stamped from the context by
   * the scoped client, overriding any value in `data`.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} data
   */
  create(context, data) {
    return scopedTransaction(context, (db) => db.building.create({ data }));
  }

  /**
   * Update a building, scoped to the tenant. Uses updateMany (so companyId can be
   * injected) then re-reads the row — both in one transaction. Returns the updated
   * building, or null if no in-tenant row matched.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} data
   */
  update(context, id, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.building.updateMany({
        where: { id, deletedAt: null },
        data,
      });
      if (count === 0) return null;
      return db.building.findFirst({ where: { id } });
    });
  }

  /**
   * Soft-delete a building (set deletedAt). Idempotent on already-deleted rows.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @returns {Promise<number>} rows affected (0 or 1)
   */
  async softDelete(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.building.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date() },
      })
    );
    return count;
  }

  /**
   * Whether a building code is already taken within the tenant. Optionally exclude one
   * id (for updates that keep the same code). Used to give a friendly 409 before hitting
   * the DB unique constraint.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} code
   * @param {string} [excludeId]
   */
  async codeExists(context, code, excludeId) {
    const found = await scopedTransaction(context, (db) =>
      db.building.findFirst({
        where: {
          code,
          deletedAt: null,
          ...(excludeId ? { NOT: { id: excludeId } } : {}),
        },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  /**
   * Whether a project id exists within the tenant. Used to validate `projectId` on
   * create/update so a building cannot be attached to another tenant's project.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} projectId
   */
  async projectExists(context, projectId) {
    const found = await scopedTransaction(context, (db) =>
      db.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } })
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
    const building = await this.getById(context, id);
    if (!building) throw new CrossTenantAccessError();
    assertSameTenant(context, building);
    return building;
  }
}

export const buildingRepository = new BuildingRepository();
export default buildingRepository;

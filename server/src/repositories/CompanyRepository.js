// ASC 3D Takeoff — CompanyRepository (COMPANY-SCOPED example).
//
// The tenant root. "Company-scoped" here means a caller can only ever see/modify THEIR
// OWN company row — the tenant key for `companies` is the row's own `id`, so the scoped
// client injects `id = <tenant>` automatically. There is no "list all companies" method
// for a tenant; that is a SUPER_ADMIN/global concern.
//
// Every method takes a TenantContext and runs through `scopedTransaction`, so each query
// is enforced TWICE: application-layer companyId/id injection + database-layer RLS.

import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { COMPANY_SORT_FIELDS } from '../validators/company.dto.js';

export class CompanyRepository {
  /**
   * Injection-safe Prisma `orderBy`. The field is re-checked against the whitelist (defence
   * in depth — the DTO already enums it) with a stable `id` tiebreak so pagination is stable.
   */
  #orderBy({ sortBy = 'name', sortOrder = 'asc' } = {}) {
    const field = COMPANY_SORT_FIELDS.includes(sortBy) ? sortBy : 'name';
    const dir = sortOrder === 'desc' ? 'desc' : 'asc';
    return [{ [field]: dir }, { id: 'asc' }];
  }

  /** Build the Prisma `where` from list filters (companies are global — no tenant predicate). */
  #listWhere({ status, search, includeDeleted } = {}) {
    return {
      ...(includeDeleted ? {} : { deletedAt: null }),
      ...(status ? { status } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  /**
   * Paginated, filtered list of all companies (SUPER_ADMIN only — must be called with an
   * UNSCOPED super-admin context so RLS `is_super_admin=on` authorizes seeing every row).
   * Each row includes its user count so the UI can warn before deletion.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {{ status?, search?, includeDeleted?, page?, pageSize?, sortBy?, sortOrder? }} [opts]
   * @returns {Promise<{ items: object[], total: number, page: number, pageSize: number }>}
   */
  async listPaged(context, opts = {}) {
    const { page = 1, pageSize = 20 } = opts;
    const where = this.#listWhere(opts);
    const orderBy = this.#orderBy(opts);

    const { items, total } = await scopedTransaction(context, async (db) => {
      const [items, total] = await Promise.all([
        db.company.findMany({
          where,
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: { _count: { select: { users: true } } },
        }),
        db.company.count({ where }),
      ]);
      return { items, total };
    });

    return { items, total, page, pageSize };
  }

  /**
   * One company by id (SUPER_ADMIN global context). Returns null when it does not exist or
   * has been soft-deleted.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  getById(context, id) {
    return scopedTransaction(context, (db) =>
      db.company.findFirst({
        where: { id, deletedAt: null },
        include: { _count: { select: { users: true } } },
      })
    );
  }

  /**
   * Create a company (SUPER_ADMIN global context) plus its 1:1 default settings row, so the
   * tenant is immediately usable. Runs in one transaction.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {{ name: string, slug: string, status?: string }} data
   */
  create(context, data) {
    return scopedTransaction(context, async (db) => {
      const company = await db.company.create({ data });
      // Default per-tenant settings (nullable 1:1). Best kept in-sync at creation.
      await db.companySettings.create({ data: { companyId: company.id } });
      return db.company.findFirst({
        where: { id: company.id },
        include: { _count: { select: { users: true } } },
      });
    });
  }

  /**
   * Update a company (SUPER_ADMIN global context). updateMany + re-read in one transaction;
   * returns the updated row or null if no live row matched.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} data
   */
  update(context, id, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.company.updateMany({
        where: { id, deletedAt: null },
        data,
      });
      if (count === 0) return null;
      return db.company.findFirst({
        where: { id },
        include: { _count: { select: { users: true } } },
      });
    });
  }

  /**
   * Soft-delete a company (set deletedAt). Idempotent on already-deleted rows.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @returns {Promise<number>} rows affected (0 or 1)
   */
  async softDelete(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.company.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date() },
      })
    );
    return count;
  }

  /**
   * Whether a slug is already taken (across live companies). Optionally exclude one id (for
   * updates that keep the same slug). Gives a friendly 409 before the DB unique constraint.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} slug
   * @param {string} [excludeId]
   */
  async slugExists(context, slug, excludeId) {
    const found = await scopedTransaction(context, (db) =>
      db.company.findFirst({
        where: {
          slug,
          deletedAt: null,
          ...(excludeId ? { NOT: { id: excludeId } } : {}),
        },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  /**
   * Count non-deleted users belonging to a company. Used to block deletion of a company that
   * still has users (would orphan them / violate the onDelete: Restrict FK).
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} companyId
   */
  async activeUserCount(context, companyId) {
    return scopedTransaction(context, (db) =>
      db.user.count({ where: { companyId, deletedAt: null } })
    );
  }

  /**
   * The caller's own company. (findFirst, not findUnique — the scoped client guards
   * unique-key reads; findFirst lets the tenant predicate be injected.)
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   */
  getCurrent(context) {
    return scopedTransaction(context, (db) =>
      // No explicit where needed: the scoped client adds `{ id: context.companyId }`.
      db.company.findFirst({
        where: { deletedAt: null },
        include: { settings: true },
      })
    );
  }

  /**
   * Update the caller's own company. updateMany (not update) so companyId/id can be
   * injected; it will only ever match the single in-tenant row.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} data
   * @returns {Promise<number>} rows affected (0 or 1)
   */
  async updateCurrent(context, data) {
    const result = await scopedTransaction(context, (db) =>
      db.company.updateMany({ where: {}, data })
    );
    return result.count;
  }

  /**
   * List ALL companies — a global, SUPER_ADMIN-only concern (a tenant user can never reach
   * this). Must be called with an UNSCOPED super-admin context: tenantClient then returns
   * the base client and RLS (`is_super_admin = on`) is what authorizes seeing every row.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   */
  listAll(context) {
    return scopedTransaction(context, (db) =>
      db.company.findMany({
        where: { deletedAt: null },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, slug: true, status: true },
      })
    );
  }

  /**
   * Per-tenant settings (1:1 with company). `companySettings` is company-scoped, so the
   * injected `companyId = <tenant>` makes this safe without naming the company explicitly.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   */
  getSettings(context) {
    return scopedTransaction(context, (db) =>
      db.companySettings.findFirst({ where: {} })
    );
  }
}

export const companyRepository = new CompanyRepository();
export default companyRepository;

// ASC 3D Takeoff — UserManagementRepository.
//
// Data access for the Settings → User Management module. Distinct from the auth-only
// `UserRepository` (which uses the base client BEFORE any tenant context exists, for login
// / refresh / me): this repository always runs through `scopedTransaction`, so every query
// is enforced TWICE — application-layer companyId injection (tenantClient) + database-layer
// RLS — exactly like the other domain repositories (Project, Building, …).
//
// Context rules (built by UserManagementService):
//   • COMPANY_ADMIN → a SCOPED context: companyId is injected on reads and stamped on
//     writes, so they can only ever see/modify their own company's users.
//   • SUPER_ADMIN   → a GLOBAL (unscoped) context: tenantClient returns the base client and
//     RLS `is_super_admin = on` authorizes cross-company reads/writes. Filter forms
//     (findFirst / findMany / updateMany / deleteMany / create) are used throughout so the
//     tenantClient guard is satisfied in both cases.
//
// The ONLY method that does NOT go through the scoped client is `emailExists`: email is a
// GLOBAL unique key (users.email @unique), so a friendly pre-check must look across all
// tenants. It returns a boolean only (no row data) — no tenant information is disclosed.
//
// Soft delete: `deletedAt` marks a user as gone; all lookups exclude soft-deleted rows.

import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { prisma } from '../lib/prisma.js';
import { USER_SORT_FIELDS } from '../validators/user.dto.js';

// Company relation shape returned alongside each user (never the password hash).
const COMPANY_SELECT = { select: { id: true, name: true, slug: true } };

export class UserManagementRepository {
  constructor(db = prisma) {
    this.db = db; // base client — used ONLY for the global email-uniqueness check
  }

  /**
   * Injection-safe Prisma `orderBy`. The field is re-checked against the whitelist (the DTO
   * already enums it) and a stable `id` tiebreak keeps pagination consistent on ties.
   */
  #orderBy({ sortBy = 'createdAt', sortOrder = 'desc' } = {}) {
    const field = USER_SORT_FIELDS.includes(sortBy) ? sortBy : 'createdAt';
    const dir = sortOrder === 'asc' ? 'asc' : 'desc';
    return [{ [field]: dir }, { id: 'asc' }];
  }

  /**
   * Build the Prisma `where` from list filters. companyId is injected by the scoped client
   * for a COMPANY_ADMIN, so it is only added here when a SUPER_ADMIN narrows to one company.
   */
  #listWhere({ search, role, status, companyId, includeDeleted } = {}) {
    const where = {
      ...(includeDeleted ? {} : { deletedAt: null }),
      ...(role ? { role } : {}),
      ...(status === 'active' ? { isActive: true } : {}),
      ...(status === 'inactive' ? { isActive: false } : {}),
      ...(companyId ? { companyId } : {}),
    };
    if (search) {
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }
    return where;
  }

  /**
   * Paginated, filtered list. Runs the count and page in one transaction so totals and rows
   * are consistent.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} [opts] validated list-query DTO
   */
  async list(context, opts = {}) {
    const { page = 1, pageSize = 20 } = opts;
    const where = this.#listWhere(opts);
    const orderBy = this.#orderBy(opts);

    const { items, total } = await scopedTransaction(context, async (db) => {
      const [items, total] = await Promise.all([
        db.user.findMany({
          where,
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: { company: COMPANY_SELECT },
        }),
        db.user.count({ where }),
      ]);
      return { items, total };
    });

    return { items, total, page, pageSize };
  }

  /**
   * One user by id, scoped to the caller's visibility. Returns null if it does not exist OR
   * is outside the caller's tenant (indistinguishable on purpose).
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  getById(context, id) {
    return scopedTransaction(context, (db) =>
      db.user.findFirst({
        where: { id, deletedAt: null },
        include: { company: COMPANY_SELECT },
      })
    );
  }

  /**
   * Create a user. For a scoped (COMPANY_ADMIN) context the tenantClient stamps companyId
   * from the context; for a global (SUPER_ADMIN) context `data.companyId` is written as-is
   * (may be null for a SUPER_ADMIN account). RLS authorizes both.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} data full row data incl. passwordHash + companyId
   */
  create(context, data) {
    return scopedTransaction(context, (db) =>
      db.user.create({ data, include: { company: COMPANY_SELECT } })
    );
  }

  /**
   * Update a user (updateMany so companyId can be injected for a scoped context), then
   * re-read — both in one transaction. Returns the updated row, or null if nothing matched.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} data
   */
  update(context, id, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.user.updateMany({ where: { id, deletedAt: null }, data });
      if (count === 0) return null;
      return db.user.findFirst({
        where: { id },
        include: { company: COMPANY_SELECT },
      });
    });
  }

  /**
   * Soft-delete a user (set deletedAt). Idempotent on already-deleted rows.
   * @returns {Promise<number>} rows affected (0 or 1)
   */
  async softDelete(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.user.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date() },
      })
    );
    return count;
  }

  /**
   * Count non-deleted users matching a role (+ optional company + active-only). Used by the
   * "last COMPANY_ADMIN" / "final SUPER_ADMIN" safety guards.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {{ role: string, companyId?: string, activeOnly?: boolean, excludeId?: string }} opts
   */
  countByRole(context, { role, companyId, activeOnly = false, excludeId } = {}) {
    return scopedTransaction(context, (db) =>
      db.user.count({
        where: {
          role,
          deletedAt: null,
          ...(activeOnly ? { isActive: true } : {}),
          ...(companyId ? { companyId } : {}),
          ...(excludeId ? { NOT: { id: excludeId } } : {}),
        },
      })
    );
  }

  /**
   * Whether an email is already registered to a non-deleted user, ANYWHERE (email is a
   * global unique key). Uses the base client because uniqueness spans all tenants; returns
   * only a boolean, so no cross-tenant data is exposed. Optionally exclude one id.
   * @param {string} email already normalized (lowercased/trimmed)
   * @param {string} [excludeId]
   */
  async emailExists(email, excludeId) {
    const found = await this.db.user.findFirst({
      where: {
        email,
        deletedAt: null,
        ...(excludeId ? { NOT: { id: excludeId } } : {}),
      },
      select: { id: true },
    });
    return Boolean(found);
  }
}

export const userManagementRepository = new UserManagementRepository();
export default userManagementRepository;

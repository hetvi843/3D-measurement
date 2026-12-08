// ASC 3D Takeoff — ReserveFundRepository.
//
// Data access for `reserve_fund_plans` and their `reserve_fund_items`, always tenant-scoped.
// Every method takes a TenantContext and runs through `scopedTransaction`, so each query is
// enforced TWICE: application-layer companyId injection (tenantClient) + database-layer RLS.
// companyId therefore never appears in the query bodies below — it is added automatically,
// and stamped onto every created row.
//
// Convention (enforced by tenantClient): tenant data uses the FILTER forms
// (findFirst / findMany / updateMany / deleteMany / createMany), never the unique-key forms
// (findUnique / update / delete), so the companyId predicate can always be injected.
//
// Nested scoping: a plan is BUILDING-scoped within its tenant; an item is PLAN-scoped. Those
// parent ids are untrusted inputs used purely to narrow results — isolation never depends on
// them, because companyId injection already prevents reading another tenant's rows.

import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { CrossTenantAccessError } from '../tenancy/tenant.errors.js';
import { assertSameTenant } from '../middleware/enforceTenantAccess.js';

const PLAN_INCLUDE = {
  building: { select: { id: true, name: true, code: true } },
  _count: { select: { items: true } },
};

export class ReserveFundRepository {
  #listWhere({ buildingId, assessmentId, search, includeDeleted, archived } = {}) {
    return {
      // Normal list = live plans; `archived` = the bin; `includeDeleted` = both.
      ...(includeDeleted ? {} : archived ? { deletedAt: { not: null } } : { deletedAt: null }),
      ...(buildingId ? { buildingId } : {}),
      ...(assessmentId ? { assessmentId } : {}),
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
    };
  }

  /** Paginated, filtered list of the tenant's reserve fund plans (newest first). */
  async list(context, opts = {}) {
    const { page = 1, pageSize = 20 } = opts;
    const where = this.#listWhere(opts);

    const { items, total } = await scopedTransaction(context, async (db) => {
      const [items, total] = await Promise.all([
        db.reserveFundPlan.findMany({
          where,
          include: PLAN_INCLUDE,
          orderBy: [{ createdAt: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.reserveFundPlan.count({ where }),
      ]);
      return { items, total };
    });

    return { items, total, page, pageSize };
  }

  /** One plan by id (with its items, ordered by year), scoped to the tenant; null if absent/foreign. */
  getById(context, id) {
    return scopedTransaction(context, (db) =>
      db.reserveFundPlan.findFirst({
        where: { id, deletedAt: null },
        include: {
          ...PLAN_INCLUDE,
          items: { orderBy: [{ year: 'asc' }, { createdAt: 'asc' }] },
        },
      })
    );
  }

  /** Lightweight plan header (no items) — used by sub-resource handlers for the 404 check. */
  getHeaderById(context, id) {
    return scopedTransaction(context, (db) =>
      db.reserveFundPlan.findFirst({ where: { id, deletedAt: null } })
    );
  }

  /** Create a plan. companyId is stamped from context. */
  create(context, data) {
    return scopedTransaction(context, (db) =>
      db.reserveFundPlan.create({ data, include: PLAN_INCLUDE })
    );
  }

  /** Update a plan, scoped to the tenant. Returns the updated row (with items) or null. */
  update(context, id, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.reserveFundPlan.updateMany({
        where: { id, deletedAt: null },
        data,
      });
      if (count === 0) return null;
      return db.reserveFundPlan.findFirst({
        where: { id },
        include: {
          ...PLAN_INCLUDE,
          items: { orderBy: [{ year: 'asc' }, { createdAt: 'asc' }] },
        },
      });
    });
  }

  /** Soft-delete (archive) a plan. Idempotent. Returns rows affected (0 or 1). */
  async softDelete(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.reserveFundPlan.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date() },
      })
    );
    return count;
  }

  /** Restore an archived plan (clear deletedAt). Returns rows affected (0 or 1). */
  async restore(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.reserveFundPlan.updateMany({
        where: { id, deletedAt: { not: null } },
        data: { deletedAt: null },
      })
    );
    return count;
  }

  // -- Validation helpers -----------------------------------------------------

  async buildingExists(context, buildingId) {
    const found = await scopedTransaction(context, (db) =>
      db.building.findFirst({ where: { id: buildingId, deletedAt: null }, select: { id: true } })
    );
    return Boolean(found);
  }

  /** Whether an assessment exists in the tenant AND belongs to the given building. */
  async assessmentInBuilding(context, assessmentId, buildingId) {
    const found = await scopedTransaction(context, (db) =>
      db.assessment.findFirst({
        where: { id: assessmentId, buildingId, deletedAt: null },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  /** Whether an asset exists in the tenant AND belongs to the given building. */
  async assetInBuilding(context, assetId, buildingId) {
    const found = await scopedTransaction(context, (db) =>
      db.asset.findFirst({
        where: { id: assetId, buildingId, deletedAt: null },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  /** The building's assets, with the fields the replacement forecast needs. */
  listBuildingAssets(context, buildingId) {
    return scopedTransaction(context, (db) =>
      db.asset.findMany({
        where: { buildingId, deletedAt: null },
        select: {
          id: true,
          name: true,
          status: true,
          priority: true,
          installDate: true,
          expectedLifeYears: true,
          conditionRating: true,
          replacementCost: true,
        },
        orderBy: { name: 'asc' },
      })
    );
  }

  // -- Reserve Fund Items -----------------------------------------------------

  #itemWhere({ assetId, year, yearFrom, yearTo } = {}) {
    const range =
      yearFrom != null || yearTo != null
        ? {
            year: {
              ...(yearFrom != null ? { gte: yearFrom } : {}),
              ...(yearTo != null ? { lte: yearTo } : {}),
            },
          }
        : {};
    return {
      ...(assetId ? { assetId } : {}),
      ...(year != null ? { year } : {}),
      ...range,
    };
  }

  /** All items for a plan, ordered by year. Scoped to the tenant. */
  listItems(context, planId, filters = {}) {
    return scopedTransaction(context, (db) =>
      db.reserveFundItem.findMany({
        where: { planId, ...this.#itemWhere(filters) },
        orderBy: [{ year: 'asc' }, { createdAt: 'asc' }],
      })
    );
  }

  getItemById(context, planId, itemId) {
    return scopedTransaction(context, (db) =>
      db.reserveFundItem.findFirst({ where: { id: itemId, planId } })
    );
  }

  createItem(context, data) {
    return scopedTransaction(context, (db) => db.reserveFundItem.create({ data }));
  }

  updateItem(context, planId, itemId, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.reserveFundItem.updateMany({
        where: { id: itemId, planId },
        data,
      });
      if (count === 0) return null;
      return db.reserveFundItem.findFirst({ where: { id: itemId } });
    });
  }

  /** Hard-delete a single item (items have no soft-delete column). Returns rows affected. */
  async deleteItem(context, planId, itemId) {
    const { count } = await scopedTransaction(context, (db) =>
      db.reserveFundItem.deleteMany({ where: { id: itemId, planId } })
    );
    return count;
  }

  /** Delete all asset-linked (generated) items for a plan — used by `generate` replace mode. */
  async deleteGeneratedItems(context, planId) {
    const { count } = await scopedTransaction(context, (db) =>
      db.reserveFundItem.deleteMany({ where: { planId, assetId: { not: null } } })
    );
    return count;
  }

  /** Bulk-insert generated items. companyId is stamped on each row by the scoped client. */
  async createManyItems(context, rows) {
    if (!rows || rows.length === 0) return 0;
    const { count } = await scopedTransaction(context, (db) =>
      db.reserveFundItem.createMany({ data: rows, skipDuplicates: true })
    );
    return count;
  }

  async getByIdOrThrow(context, id) {
    const plan = await this.getById(context, id);
    if (!plan) throw new CrossTenantAccessError();
    assertSameTenant(context, plan);
    return plan;
  }
}

export const reserveFundRepository = new ReserveFundRepository();
export default reserveFundRepository;

// ASC 3D Takeoff — AssetRepository.
//
// Data access for the `assets` table (and its `asset_lifecycle_events` history), always
// tenant-scoped. Every method takes a TenantContext and runs through `scopedTransaction`,
// so each query is enforced TWICE: application-layer companyId injection (tenantClient) +
// database-layer RLS. companyId therefore never appears in the query bodies below — it is
// added automatically, and stamped onto every created row.
//
// Convention (enforced by tenantClient): tenant data uses the FILTER forms
// (findFirst / findMany / updateMany / deleteMany), never the unique-key forms
// (findUnique / update / delete), so the companyId predicate can always be injected.
//
// Nested scoping: an asset is BUILDING-scoped within its tenant. `buildingId` is an
// untrusted input used purely to narrow results — isolation never depends on it, because
// companyId injection already prevents reading another tenant's rows.

import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { CrossTenantAccessError } from '../tenancy/tenant.errors.js';
import { assertSameTenant } from '../middleware/enforceTenantAccess.js';

// Relations included on every asset read so the API can surface names without extra queries.
const ASSET_INCLUDE = {
  project: { select: { id: true, name: true } },
  category: { select: { id: true, name: true, code: true } },
  assetType: { select: { id: true, name: true, code: true } },
  condition: { select: { id: true, name: true, code: true } },
  manufacturerRef: { select: { id: true, name: true } },
  // Shared building ontology (Task 3) — surfaced on every asset read.
  buildingElementType: { select: { id: true, name: true, code: true } },
  buildingElementSubtype: { select: { id: true, name: true, code: true } },
};

export class AssetRepository {
  /**
   * Build the Prisma `where` from list filters. companyId is injected by the scoped
   * client, so it is intentionally absent here.
   */
  #listWhere({ projectId, buildingId, categoryId, manufacturerId, assetTypeId, status, priority, search, includeDeleted } = {}) {
    return {
      ...(includeDeleted ? {} : { deletedAt: null }),
      ...(projectId ? { projectId } : {}),
      ...(buildingId ? { buildingId } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(manufacturerId ? { manufacturerId } : {}),
      ...(assetTypeId ? { assetTypeId } : {}),
      ...(status ? { status } : {}),
      ...(priority ? { priority } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { modelNumber: { contains: search, mode: 'insensitive' } },
              { serialNumber: { contains: search, mode: 'insensitive' } },
              { manufacturerRef: { name: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
  }

  /**
   * Paginated, filtered list of the tenant's assets. Runs the count and the page in one
   * transaction so totals and rows are consistent. Includes the category for display.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {{ buildingId?, categoryId?, status?, priority?, search?, includeDeleted?, page?, pageSize? }} [opts]
   * @returns {Promise<{ items: object[], total: number, page: number, pageSize: number }>}
   */
  async list(context, opts = {}) {
    const { page = 1, pageSize = 20 } = opts;
    const where = this.#listWhere(opts);

    const { items, total } = await scopedTransaction(context, async (db) => {
      const [items, total] = await Promise.all([
        db.asset.findMany({
          where,
          include: ASSET_INCLUDE,
          orderBy: [{ priority: 'desc' }, { name: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.asset.count({ where }),
      ]);
      return { items, total };
    });

    return { items, total, page, pageSize };
  }

  /**
   * One asset by id, scoped to the tenant. Returns null if it does not exist OR belongs to
   * another tenant (indistinguishable on purpose).
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  getById(context, id) {
    return scopedTransaction(context, (db) =>
      db.asset.findFirst({
        where: { id, deletedAt: null },
        include: ASSET_INCLUDE,
      })
    );
  }

  /**
   * Create an asset in the caller's tenant. companyId is stamped from the context by the
   * scoped client, overriding any value in `data`.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} data
   */
  create(context, data) {
    return scopedTransaction(context, (db) =>
      db.asset.create({ data, include: ASSET_INCLUDE })
    );
  }

  /**
   * Update an asset, scoped to the tenant. Uses updateMany (so companyId can be injected)
   * then re-reads the row — both in one transaction. Returns the updated asset, or null if
   * no in-tenant row matched.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} data
   */
  update(context, id, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.asset.updateMany({
        where: { id, deletedAt: null },
        data,
      });
      if (count === 0) return null;
      return db.asset.findFirst({ where: { id }, include: ASSET_INCLUDE });
    });
  }

  /**
   * Soft-delete an asset (set deletedAt). Idempotent on already-deleted rows.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @returns {Promise<number>} rows affected (0 or 1)
   */
  async softDelete(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.asset.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date() },
      })
    );
    return count;
  }

  /**
   * Whether a building id exists within the tenant. Used to validate `buildingId` on
   * create/update so an asset cannot be attached to another tenant's building.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} buildingId
   */
  async buildingExists(context, buildingId) {
    const found = await scopedTransaction(context, (db) =>
      db.building.findFirst({
        where: { id: buildingId, deletedAt: null },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  /**
   * List the Asset Categories the tenant may assign: its own categories AND the global
   * (companyId = NULL) lookup rows. The scoped client unions both automatically for reads,
   * so no companyId predicate appears here. Ordered by name for stable select menus.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @returns {Promise<object[]>}
   */
  listCategories(context) {
    return scopedTransaction(context, (db) =>
      db.assetCategory.findMany({ orderBy: { name: 'asc' } })
    );
  }

  /**
   * Whether a category id is usable by the tenant. The scoped client makes `findFirst`
   * see the tenant's own categories AND global (companyId = NULL) lookup rows, so this
   * accepts either — exactly the categories the tenant is allowed to assign.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} categoryId
   */
  async categoryExists(context, categoryId) {
    return this.lookupExists(context, 'assetCategory', categoryId);
  }

  /**
   * Whether a project id exists within the tenant. Used to validate the optional `projectId`
   * on an asset (assets belong to a project — Task 12).
   */
  async projectExists(context, projectId) {
    const found = await scopedTransaction(context, (db) =>
      db.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } })
    );
    return Boolean(found);
  }

  /**
   * Generic "is this lookup id usable by the tenant?" for any of the shared-optional lookup
   * models (assetCategory / assetType / assetCondition / manufacturer). The scoped client makes
   * findFirst see the tenant's own rows AND global (companyId = NULL) rows, so either resolves.
   */
  async lookupExists(context, model, id) {
    const found = await scopedTransaction(context, (db) =>
      db[model].findFirst({ where: { id }, select: { id: true } })
    );
    return Boolean(found);
  }

  /**
   * Whether an assessment id exists within the tenant. Used to validate the optional
   * `assessmentId` link on a lifecycle event.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} assessmentId
   */
  async assessmentExists(context, assessmentId) {
    const found = await scopedTransaction(context, (db) =>
      db.assessment.findFirst({
        where: { id: assessmentId, deletedAt: null },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  // -- Asset Lifecycle Events -------------------------------------------------

  /**
   * Append-only history for an asset, newest first. Scoped to the tenant; `assetId` only
   * narrows within the tenant. Optionally filter by the (DB-form) event type.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} assetId
   * @param {{ type?: string }} [filters] type is the Prisma enum token (e.g. 'INSPECT')
   */
  listEvents(context, assetId, { type } = {}) {
    return scopedTransaction(context, (db) =>
      db.assetLifecycleEvent.findMany({
        where: { assetId, ...(type ? { type } : {}) },
        orderBy: { eventDate: 'desc' },
      })
    );
  }

  /**
   * Record a lifecycle event AND apply the derived patch to its asset in a single
   * transaction (atomic: either both happen or neither). companyId is stamped on the new
   * event by the scoped client. Returns the created event.
   *
   * The asset patch is computed by AssetService (status/condition denormalization); the
   * `updateMany` re-applies the tenant + not-deleted guard so a concurrently-deleted asset
   * is not silently revived.
   *
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} eventData { assetId, type, eventDate, cost?, conditionRating?, assessmentId?, performedById?, notes? }
   * @param {object} [assetPatch] partial Asset update; skipped when empty
   */
  createEvent(context, eventData, assetPatch = {}) {
    return scopedTransaction(context, async (db) => {
      const event = await db.assetLifecycleEvent.create({ data: eventData });
      if (assetPatch && Object.keys(assetPatch).length > 0) {
        await db.asset.updateMany({
          where: { id: eventData.assetId, deletedAt: null },
          data: assetPatch,
        });
      }
      return event;
    });
  }

  /**
   * Fetch by id and assert tenant ownership; throws CrossTenantAccessError if absent or
   * foreign. (Scoping already guarantees this — the assert is the auditable backstop.)
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async getByIdOrThrow(context, id) {
    const asset = await this.getById(context, id);
    if (!asset) throw new CrossTenantAccessError();
    assertSameTenant(context, asset);
    return asset;
  }
}

export const assetRepository = new AssetRepository();
export default assetRepository;

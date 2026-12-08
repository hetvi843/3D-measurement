// ASC 3D Takeoff — AssetService.
//
// Business logic for the Asset Management module. Controllers stay thin: they pass the
// TenantContext + validated DTO here and get back API-ready objects. This layer owns the
// rules that are NOT expressible in a Zod schema or a DB constraint:
//   • buildingId must reference a building IN THE SAME tenant (building scoping)
//   • categoryId must reference a usable Asset Category (tenant-owned OR global lookup)
//   • assessmentId on a lifecycle event must belong to the same tenant
//   • "Remaining Useful Life" is DERIVED from expectedLifeYears + installDate
//   • the API field `notes` is persisted to the `description` column
//   • recording a lifecycle event DENORMALIZES onto the asset (status / condition /
//     lastInspectedAt), so the asset row always reflects its latest known state
//   • not-found vs. cross-tenant are both surfaced as 404 (no existence disclosure)
//
// It is framework-agnostic (no req/res) and delegates all persistence to AssetRepository.

import { assetRepository } from '../repositories/AssetRepository.js';
import { NotFoundError, BadRequestError } from '../lib/AppError.js';
import {
  LIFECYCLE_EVENT_TYPE_TO_DB,
  LIFECYCLE_EVENT_TYPE_FROM_DB,
} from '../validators/asset.dto.js';

// Approximate length of a year in ms (accounts for leap years on average).
const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

export class AssetService {
  constructor(repo = assetRepository) {
    this.repo = repo;
  }

  /**
   * Paginated list of the tenant's assets.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} query validated list-query DTO
   */
  async list(context, query = {}) {
    const { items, total, page, pageSize } = await this.repo.list(context, query);
    return {
      data: items.map(toApiAsset),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /**
   * List the Asset Categories the tenant may assign (its own + global lookups). Read-only
   * reference data used to populate the asset create/edit forms. Returns a flat array (no
   * pagination): the category set is small and bounded.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   */
  async listCategories(context) {
    const categories = await this.repo.listCategories(context);
    return { data: categories.map(toApiCategory) };
  }

  /**
   * Fetch one asset or 404.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async getById(context, id) {
    const asset = await this.repo.getById(context, id);
    if (!asset) throw new NotFoundError('Asset not found', 'ASSET_NOT_FOUND');
    return toApiAsset(asset);
  }

  /**
   * Create an asset. Validates the building + category are in-tenant, maps the DTO onto
   * the model columns, and stamps companyId (in the repo) so it cannot be spoofed.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} dto validated create DTO
   */
  async create(context, dto) {
    await this.#assertReferences(context, dto);
    const created = await this.repo.create(context, toAssetData(dto));
    return toApiAsset(created);
  }

  /**
   * Update an asset (partial). 404 if it does not exist in the tenant. Re-validates
   * buildingId / categoryId when they are being changed.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} dto validated update DTO
   */
  async update(context, id, dto) {
    // Confirm it exists in-tenant first → clean 404 rather than a silent no-op.
    await this.getById(context, id);
    await this.#assertReferences(context, dto);

    const updated = await this.repo.update(context, id, toAssetData(dto));
    if (!updated) throw new NotFoundError('Asset not found', 'ASSET_NOT_FOUND');
    return toApiAsset(updated);
  }

  /**
   * Soft-delete an asset. 404 if it does not exist in the tenant.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async remove(context, id) {
    const count = await this.repo.softDelete(context, id);
    if (count === 0) throw new NotFoundError('Asset not found', 'ASSET_NOT_FOUND');
  }

  // -- Asset Lifecycle Events -------------------------------------------------

  /**
   * List an asset's lifecycle history (newest first). 404 if the asset is not in-tenant.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} assetId
   * @param {{ type?: string }} [query] type is the business-form event type
   */
  async listEvents(context, assetId, query = {}) {
    await this.getById(context, assetId); // tenant-scoped existence check → 404
    const dbType = query.type ? LIFECYCLE_EVENT_TYPE_TO_DB[query.type] : undefined;
    const events = await this.repo.listEvents(context, assetId, { type: dbType });
    return { data: events.map(toApiEvent) };
  }

  /**
   * Record an Asset Lifecycle Event (Installed / Inspected / Repaired / Replaced /
   * Retired) and denormalize its effect onto the asset. The event is the source of truth;
   * the asset columns are a cached "latest state" for fast listing/filtering.
   *
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} assetId
   * @param {object} dto validated event DTO
   */
  async recordEvent(context, assetId, dto) {
    await this.getById(context, assetId); // tenant-scoped existence check → 404

    if (dto.assessmentId) {
      const ok = await this.repo.assessmentExists(context, dto.assessmentId);
      if (!ok) {
        throw new BadRequestError(
          'assessmentId does not reference an assessment in this company',
          { code: 'INVALID_ASSESSMENT' }
        );
      }
    }

    const eventData = {
      assetId,
      type: LIFECYCLE_EVENT_TYPE_TO_DB[dto.type],
      eventDate: dto.eventDate,
      cost: dto.cost ?? null,
      conditionRating: dto.conditionRating ?? null,
      assessmentId: dto.assessmentId ?? null,
      // Audit trail: the actor is the authenticated principal, never client-supplied.
      performedById: context.userId ?? null,
      notes: dto.notes ?? null,
    };

    const assetPatch = buildAssetPatchForEvent(dto);
    const event = await this.repo.createEvent(context, eventData, assetPatch);
    return toApiEvent(event);
  }

  // -------------------------------------------------------------------------

  /**
   * Validate every FK reference present on the DTO belongs to (or is usable by) the tenant.
   * Only checks fields that are actually provided, so it serves both create and update.
   * `manufacturerId` is required on create (the DTO enforces presence); here we just verify
   * whatever id was given actually resolves to a usable manufacturer.
   */
  async #assertReferences(context, dto) {
    if (dto.projectId != null) {
      const ok = await this.repo.projectExists(context, dto.projectId);
      if (!ok) throw new BadRequestError('projectId does not reference a project in this company', { code: 'INVALID_PROJECT' });
    }
    if (dto.buildingId != null) {
      const ok = await this.repo.buildingExists(context, dto.buildingId);
      if (!ok) throw new BadRequestError('buildingId does not reference a building in this company', { code: 'INVALID_BUILDING' });
    }
    if (dto.categoryId != null) {
      const ok = await this.repo.lookupExists(context, 'assetCategory', dto.categoryId);
      if (!ok) throw new BadRequestError('categoryId does not reference a usable asset category', { code: 'INVALID_ASSET_CATEGORY' });
    }
    if (dto.assetTypeId != null) {
      const ok = await this.repo.lookupExists(context, 'assetType', dto.assetTypeId);
      if (!ok) throw new BadRequestError('assetTypeId does not reference a usable asset type', { code: 'INVALID_ASSET_TYPE' });
    }
    if (dto.assetConditionId != null) {
      const ok = await this.repo.lookupExists(context, 'assetCondition', dto.assetConditionId);
      if (!ok) throw new BadRequestError('assetConditionId does not reference a usable asset condition', { code: 'INVALID_ASSET_CONDITION' });
    }
    if (dto.manufacturerId != null) {
      const ok = await this.repo.lookupExists(context, 'manufacturer', dto.manufacturerId);
      if (!ok) throw new BadRequestError('manufacturerId does not reference a usable manufacturer', { code: 'INVALID_MANUFACTURER' });
    }
  }
}

/**
 * Map the validated DTO onto Prisma `Asset` columns. Only keys present in the DTO are
 * copied, so this works for both create (full) and update (partial). The API's `notes`
 * field is persisted to the `description` column (the model's only free-text field).
 */
export function toAssetData(dto) {
  const data = {};
  const passthrough = [
    'projectId',
    'buildingId',
    'categoryId',
    'manufacturerId',
    'assetTypeId',
    'assetConditionId',
    'buildingElementTypeId',
    'buildingElementSubtypeId',
    'drawingId',
    'sourceMeasurementClientId',
    'name',
    'status',
    'priority',
    'modelNumber',
    'serialNumber',
    'location',
    'installDate',
    'expectedLifeYears',
    'warrantyExpiry',
    'conditionRating',
    'replacementCost',
    'metadata',
  ];
  for (const key of passthrough) {
    if (dto[key] !== undefined) data[key] = dto[key];
  }
  // API `notes` → DB `description`.
  if (dto.notes !== undefined) data.description = dto.notes;
  return data;
}

/**
 * Derive the asset columns affected by a lifecycle event. The asset row is a denormalized
 * cache of "latest known state"; the append-only event history remains the source of truth.
 *
 *   INSTALLED → record installDate (= eventDate), mark ACTIVE
 *   INSPECTED → bump lastInspectedAt; carry through the recorded condition
 *   REPAIRED  → back in service (ACTIVE); carry through the recorded condition
 *   REPLACED  → status REPLACED
 *   RETIRED   → status DECOMMISSIONED
 */
export function buildAssetPatchForEvent(dto) {
  const patch = {};
  switch (dto.type) {
    case 'INSTALLED':
      patch.status = 'ACTIVE';
      patch.installDate = dto.eventDate;
      break;
    case 'INSPECTED':
      patch.lastInspectedAt = dto.eventDate;
      break;
    case 'REPAIRED':
      patch.status = 'ACTIVE';
      break;
    case 'REPLACED':
      patch.status = 'REPLACED';
      break;
    case 'RETIRED':
      patch.status = 'DECOMMISSIONED';
      break;
    default:
      break;
  }
  // An event may carry an updated condition rating regardless of type.
  if (dto.conditionRating != null) patch.conditionRating = dto.conditionRating;
  return patch;
}

/**
 * "Remaining Useful Life" in years — DERIVED, never stored. Null when we lack the inputs;
 * full lifespan when not yet installed; floored at 0 once past end-of-life. Rounded to one
 * decimal place.
 */
export function remainingUsefulLifeYears(asset) {
  if (asset.expectedLifeYears == null) return null;
  if (!asset.installDate) return asset.expectedLifeYears; // not yet installed → full life
  const elapsed = (Date.now() - new Date(asset.installDate).getTime()) / MS_PER_YEAR;
  const remaining = asset.expectedLifeYears - elapsed;
  return Math.round(Math.max(0, remaining) * 10) / 10;
}

/**
 * Shape a Prisma Asset row for the API: convert the Decimal cost to a plain number, expose
 * the `description` column as `notes`, attach the derived remaining-useful-life, and
 * surface the category (when included). Dates are left as Date (Express serializes to ISO).
 */
export function toApiAsset(a) {
  if (!a) return a;
  const lookup = (row) => (row ? { id: row.id, name: row.name, code: row.code ?? null } : null);
  return {
    id: a.id,
    // Classification
    projectId: a.projectId ?? null,
    project: a.project ? { id: a.project.id, name: a.project.name } : null,
    buildingId: a.buildingId ?? null,
    categoryId: a.categoryId ?? null,
    category: lookup(a.category),
    assetTypeId: a.assetTypeId ?? null,
    assetType: lookup(a.assetType),
    assetConditionId: a.assetConditionId ?? null,
    condition: lookup(a.condition),
    // Shared building ontology + Blueprint → Measurement → Asset provenance (Task 3).
    buildingElementTypeId: a.buildingElementTypeId ?? null,
    buildingElementType: lookup(a.buildingElementType),
    buildingElementSubtypeId: a.buildingElementSubtypeId ?? null,
    buildingElementSubtype: lookup(a.buildingElementSubtype),
    drawingId: a.drawingId ?? null,
    sourceMeasurementClientId: a.sourceMeasurementClientId ?? null,
    name: a.name,
    status: a.status,
    priority: a.priority,
    // Identification
    manufacturerId: a.manufacturerId ?? null,
    manufacturer: a.manufacturerRef ? { id: a.manufacturerRef.id, name: a.manufacturerRef.name } : null,
    manufacturerName: a.manufacturerRef?.name ?? a.manufacturer ?? null, // display fallback to legacy free-text
    modelNumber: a.modelNumber,
    serialNumber: a.serialNumber,
    location: a.location,
    // Lifecycle & condition
    installDate: a.installDate,
    expectedLifeYears: a.expectedLifeYears,
    warrantyExpiry: a.warrantyExpiry ?? null,
    remainingUsefulLifeYears: remainingUsefulLifeYears(a),
    conditionRating: a.conditionRating,
    lastInspectedAt: a.lastInspectedAt,
    // Financial
    replacementCost: a.replacementCost == null ? null : Number(a.replacementCost),
    // Notes & metadata (API `notes` ← DB `description`)
    notes: a.description ?? null,
    metadata: a.metadata ?? null,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/**
 * Shape an AssetCategory row for the API. `isGlobal` tells the UI a category is a shared
 * lookup (companyId = NULL) vs. one the tenant owns — handy for labelling but not required.
 */
export function toApiCategory(c) {
  if (!c) return c;
  return {
    id: c.id,
    name: c.name,
    code: c.code,
    description: c.description ?? null,
    defaultUsefulLifeYrs: c.defaultUsefulLifeYrs ?? null,
    isGlobal: c.companyId == null,
  };
}

/** Shape an AssetLifecycleEvent row for the API (DB enum token → business-form `type`). */
export function toApiEvent(e) {
  if (!e) return e;
  return {
    id: e.id,
    assetId: e.assetId,
    type: LIFECYCLE_EVENT_TYPE_FROM_DB[e.type] ?? e.type,
    eventDate: e.eventDate,
    cost: e.cost == null ? null : Number(e.cost),
    conditionRating: e.conditionRating,
    assessmentId: e.assessmentId,
    performedById: e.performedById,
    notes: e.notes,
    createdAt: e.createdAt,
  };
}

export const assetService = new AssetService();
export default assetService;

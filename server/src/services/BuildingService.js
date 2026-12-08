// ASC 3D Takeoff — BuildingService.
//
// Business logic for the Building Management module. Controllers stay thin: they pass the
// TenantContext + validated DTO here and get back API-ready objects. This layer owns the
// rules that are NOT expressible in a Zod schema or a DB constraint:
//   • a building's projectId must reference a project IN THE SAME tenant
//   • building `code` is unique per tenant (friendly 409 instead of a raw DB error)
//   • not-found vs. cross-tenant are both surfaced as 404 (no existence disclosure)
//
// It is framework-agnostic (no req/res) and delegates all persistence to BuildingRepository.

import { buildingRepository } from '../repositories/BuildingRepository.js';
import { NotFoundError, ConflictError, BadRequestError } from '../lib/AppError.js';

export class BuildingService {
  constructor(repo = buildingRepository) {
    this.repo = repo;
  }

  /**
   * Paginated list of the tenant's buildings.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} query validated list-query DTO
   */
  async list(context, query = {}) {
    const { items, total, page, pageSize } = await this.repo.list(context, query);
    return {
      data: items.map(toApiBuilding),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /**
   * Fetch one building or 404.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async getById(context, id) {
    const building = await this.repo.getById(context, id);
    if (!building) throw new NotFoundError('Building not found', 'BUILDING_NOT_FOUND');
    return toApiBuilding(building);
  }

  /**
   * Create a building.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} dto validated create DTO
   */
  async create(context, dto) {
    await this.#assertProjectInTenant(context, dto.projectId);

    if (dto.code && (await this.repo.codeExists(context, dto.code))) {
      throw new ConflictError('A building with this code already exists', {
        code: 'BUILDING_CODE_TAKEN',
      });
    }

    try {
      const created = await this.repo.create(context, dto);
      return toApiBuilding(created);
    } catch (err) {
      throw mapPrismaError(err);
    }
  }

  /**
   * Update a building (partial). 404 if it does not exist in the tenant.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} dto validated update DTO
   */
  async update(context, id, dto) {
    // Confirm it exists in-tenant first → clean 404 rather than a silent no-op.
    await this.getById(context, id);

    if (dto.projectId !== undefined) {
      await this.#assertProjectInTenant(context, dto.projectId);
    }
    if (dto.code && (await this.repo.codeExists(context, dto.code, id))) {
      throw new ConflictError('A building with this code already exists', {
        code: 'BUILDING_CODE_TAKEN',
      });
    }

    try {
      const updated = await this.repo.update(context, id, dto);
      if (!updated) throw new NotFoundError('Building not found', 'BUILDING_NOT_FOUND');
      return toApiBuilding(updated);
    } catch (err) {
      throw mapPrismaError(err);
    }
  }

  /**
   * Soft-delete a building. 404 if it does not exist in the tenant.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async remove(context, id) {
    const count = await this.repo.softDelete(context, id);
    if (count === 0) throw new NotFoundError('Building not found', 'BUILDING_NOT_FOUND');
  }

  // -------------------------------------------------------------------------

  /** projectId is optional; when present it must belong to the caller's tenant. */
  async #assertProjectInTenant(context, projectId) {
    if (!projectId) return; // null/undefined → unassigned, allowed
    const exists = await this.repo.projectExists(context, projectId);
    if (!exists) {
      throw new BadRequestError('projectId does not reference a project in this company', {
        code: 'INVALID_PROJECT',
      });
    }
  }
}

/**
 * Shape a Prisma Building row for the API: convert the Decimal area to a plain number and
 * drop tenant bookkeeping the client does not need. Dates are left as Date (Express
 * serializes them to ISO strings).
 */
export function toApiBuilding(b) {
  if (!b) return b;
  return {
    id: b.id,
    // Building Information
    name: b.name,
    code: b.code,
    projectId: b.projectId,
    // The owning project (when the list query included it), so a picker can qualify a building
    // by its project and skip buildings whose project is archived.
    project: b.project ? { id: b.project.id, name: b.project.name, status: b.project.status } : undefined,
    status: b.status,
    // Address Information
    addressLine1: b.addressLine1,
    addressLine2: b.addressLine2,
    city: b.city,
    region: b.region,
    postalCode: b.postalCode,
    country: b.country,
    // Construction Information
    yearBuilt: b.yearBuilt,
    storeys: b.storeys,
    grossFloorAreaSqm: b.grossFloorAreaSqm == null ? null : Number(b.grossFloorAreaSqm),
    // Building Metadata
    metadata: b.metadata ?? null,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

/**
 * Translate known Prisma errors to AppErrors. P2002 = unique constraint (the
 * companyId+code index) → 409. Anything else bubbles up as-is (→ masked 500).
 */
function mapPrismaError(err) {
  if (err?.code === 'P2002') {
    return new ConflictError('A building with this code already exists', {
      code: 'BUILDING_CODE_TAKEN',
    });
  }
  return err;
}

export const buildingService = new BuildingService();
export default buildingService;

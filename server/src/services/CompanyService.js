// ASC 3D Takeoff — CompanyService.
//
// Business logic for the (SUPER_ADMIN-only) Company Management module and the company
// pickers used by the frontend tenant bootstrap / user forms. Company is the tenant ROOT,
// so managing companies is a GLOBAL operation: every method builds an UNSCOPED super-admin
// TenantContext straight from the authenticated principal (it never honours an X-Company-Id
// impersonation header), so the caller always sees/acts on the full set of tenants. Access
// is gated to SUPER_ADMIN at the route (requireRole).
//
// This adds NO new tenancy rules: it reuses the existing TenantContext + scopedTransaction
// (RLS) machinery. Under a super-admin context RLS `is_super_admin=on` authorizes the reads
// and writes; the application-layer tenant client is a pass-through (unscoped).

import { companyRepository } from '../repositories/CompanyRepository.js';
import { TenantContext } from '../tenancy/TenantContext.js';
import { NotFoundError, ConflictError, BadRequestError } from '../lib/AppError.js';
import { slugify } from '../validators/company.dto.js';

export class CompanyService {
  constructor(repo = companyRepository) {
    this.repo = repo;
  }

  /**
   * Every company in the system as a flat array (SUPER_ADMIN only). Powers the company
   * pickers (user create/edit form, Users company filter). Kept for backward compatibility.
   * @param {AuthPrincipal} auth
   */
  async listAll(auth) {
    const context = this.#contextFor(auth);
    const { items } = await this.repo.listPaged(context, { page: 1, pageSize: 1000 });
    return items.map(toApiCompany);
  }

  /**
   * Paginated, filtered, sorted list for the Company Management page.
   * @param {AuthPrincipal} auth
   * @param {object} query validated list-query DTO
   */
  async list(auth, query = {}) {
    const context = this.#contextFor(auth);
    const { items, total, page, pageSize } = await this.repo.listPaged(context, {
      ...query,
      page: query.page ?? 1,
    });
    return {
      data: items.map(toApiCompany),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /**
   * One company by id or 404.
   * @param {AuthPrincipal} auth
   * @param {string} id
   */
  async getById(auth, id) {
    const context = this.#contextFor(auth);
    const company = await this.repo.getById(context, id);
    if (!company) throw new NotFoundError('Company not found', 'COMPANY_NOT_FOUND');
    return toApiCompany(company);
  }

  /**
   * Create a company. Slug is derived from the name when omitted and made unique.
   * @param {AuthPrincipal} auth
   * @param {object} dto validated create DTO
   */
  async create(auth, dto) {
    const context = this.#contextFor(auth);
    const slug = await this.#resolveSlug(context, dto.slug, dto.name);

    try {
      const created = await this.repo.create(context, {
        name: dto.name,
        slug,
        status: dto.status ?? 'ACTIVE',
      });
      return toApiCompany(created);
    } catch (err) {
      throw mapPrismaError(err);
    }
  }

  /**
   * Update a company (partial). 404 if it does not exist.
   * @param {AuthPrincipal} auth
   * @param {string} id
   * @param {object} dto validated update DTO
   */
  async update(auth, id, dto) {
    const context = this.#contextFor(auth);
    const existing = await this.repo.getById(context, id); // confirm it exists → clean 404
    if (!existing) throw new NotFoundError('Company not found', 'COMPANY_NOT_FOUND');

    const patch = {};
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.status !== undefined) patch.status = dto.status;
    if (dto.slug !== undefined) {
      if (await this.repo.slugExists(context, dto.slug, id)) {
        throw new ConflictError('A company with this slug already exists', {
          code: 'COMPANY_SLUG_TAKEN',
        });
      }
      patch.slug = dto.slug;
    }

    try {
      const updated = await this.repo.update(context, id, patch);
      if (!updated) throw new NotFoundError('Company not found', 'COMPANY_NOT_FOUND');
      return toApiCompany(updated);
    } catch (err) {
      throw mapPrismaError(err);
    }
  }

  /**
   * Activate / deactivate / suspend a company.
   * @param {AuthPrincipal} auth
   * @param {string} id
   * @param {string} status one of COMPANY_STATUSES
   */
  async setStatus(auth, id, status) {
    const context = this.#contextFor(auth);
    const updated = await this.repo.update(context, id, { status });
    if (!updated) throw new NotFoundError('Company not found', 'COMPANY_NOT_FOUND');
    return toApiCompany(updated);
  }

  /**
   * Soft-delete a company. Refuses while the company still has users (they would be orphaned
   * / the onDelete: Restrict FK would block a hard delete anyway) — the admin must reassign
   * or remove those users first.
   * @param {AuthPrincipal} auth
   * @param {string} id
   */
  async remove(auth, id) {
    const context = this.#contextFor(auth);
    const company = await this.repo.getById(context, id);
    if (!company) throw new NotFoundError('Company not found', 'COMPANY_NOT_FOUND');

    const userCount = await this.repo.activeUserCount(context, id);
    if (userCount > 0) {
      throw new BadRequestError(
        `This company still has ${userCount} user${userCount === 1 ? '' : 's'} — remove or reassign them before deleting the company`,
        { code: 'COMPANY_HAS_USERS' }
      );
    }

    const count = await this.repo.softDelete(context, id);
    if (count === 0) throw new NotFoundError('Company not found', 'COMPANY_NOT_FOUND');
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /** Unscoped super-admin context (no impersonation): a global view of all tenants. */
  #contextFor(auth) {
    return TenantContext.fromAuth(auth);
  }

  /**
   * Resolve the slug to store: an explicit slug must be free (409 if taken); an omitted slug
   * is derived from the name and de-duplicated with a numeric suffix (acme, acme-2, …).
   */
  async #resolveSlug(context, explicitSlug, name) {
    if (explicitSlug) {
      if (await this.repo.slugExists(context, explicitSlug)) {
        throw new ConflictError('A company with this slug already exists', {
          code: 'COMPANY_SLUG_TAKEN',
        });
      }
      return explicitSlug;
    }

    const base = slugify(name) || 'company';
    let candidate = base;
    let n = 1;
    // Bounded loop — extremely unlikely to iterate more than a couple of times.
    while (await this.repo.slugExists(context, candidate)) {
      n += 1;
      candidate = `${base}-${n}`;
      if (n > 1000) {
        throw new ConflictError('Could not generate a unique slug — please provide one', {
          code: 'COMPANY_SLUG_TAKEN',
        });
      }
    }
    return candidate;
  }
}

/** Shape a Prisma Company row for the API (whitelist; drop soft-delete bookkeeping). */
export function toApiCompany(c) {
  if (!c) return c;
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    status: c.status,
    userCount: c._count?.users ?? undefined,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

/** Translate known Prisma errors to AppErrors. P2002 = unique constraint (slug) → 409. */
function mapPrismaError(err) {
  if (err?.code === 'P2002') {
    return new ConflictError('A company with this slug already exists', {
      code: 'COMPANY_SLUG_TAKEN',
    });
  }
  return err;
}

export const companyService = new CompanyService();
export default companyService;

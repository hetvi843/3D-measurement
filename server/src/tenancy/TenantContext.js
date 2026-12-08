// ASC 3D Takeoff — TenantContext.
//
// Immutable value object describing WHO is making a request and WHICH tenant they act
// within, for the lifetime of a single request. Everything in the tenancy layer (scoped
// Prisma client, RLS GUCs, repository filters) derives from this one object, so there is
// exactly one source of truth for "the current tenant".
//
// Construction is centralized in `fromAuth(req.auth)` so the rules for deriving a tenant
// from an authenticated principal live in one place.

import { TenantContextError } from './tenant.errors.js';

export class TenantContext {
  /**
   * @param {object} p
   * @param {string|null} p.companyId  tenant the request acts within (null only for a
   *                                    SUPER_ADMIN acting cross-tenant / globally)
   * @param {string} p.userId
   * @param {string} p.role
   * @param {boolean} p.isSuperAdmin
   */
  constructor({ companyId, userId, role, isSuperAdmin }) {
    this.companyId = companyId ?? null;
    this.userId = userId;
    this.role = role;
    this.isSuperAdmin = Boolean(isSuperAdmin);
    Object.freeze(this);
  }

  /**
   * True when application-layer filters and RLS should be scoped to a specific company.
   * A SUPER_ADMIN with no chosen company operates globally (no scoping); a SUPER_ADMIN
   * who selected a company (impersonation) IS scoped, like any tenant user.
   */
  get isScoped() {
    return this.companyId != null;
  }

  /**
   * Build a context from the authenticated principal (`req.auth`, set by `authenticate`).
   * Optional `impersonateCompanyId` lets a SUPER_ADMIN act within a chosen tenant.
   *
   * @param {{ userId: string, companyId: string|null, role: string, isSuperAdmin: boolean }} auth
   * @param {string|null} [impersonateCompanyId]
   * @returns {TenantContext}
   */
  static fromAuth(auth, impersonateCompanyId = null) {
    if (!auth || !auth.userId) {
      throw new TenantContextError('Authentication is required before tenant resolution');
    }

    if (auth.isSuperAdmin) {
      // Super admin: company is optional. If they pass a company id they are scoped to
      // it; otherwise they operate globally (companyId = null).
      return new TenantContext({
        companyId: impersonateCompanyId ?? null,
        userId: auth.userId,
        role: auth.role,
        isSuperAdmin: true,
      });
    }

    // Every non-super-admin MUST belong to a company.
    if (!auth.companyId) {
      throw new TenantContextError(
        'User is not associated with a company',
        'USER_HAS_NO_COMPANY'
      );
    }

    return new TenantContext({
      companyId: auth.companyId,
      userId: auth.userId,
      role: auth.role,
      isSuperAdmin: false,
    });
  }

  /** Value used for the `app.current_company` Postgres GUC (empty string → SQL NULL). */
  get rlsCompanyValue() {
    return this.companyId ?? '';
  }

  /** Value used for the `app.is_super_admin` Postgres GUC. */
  get rlsSuperAdminValue() {
    return this.isSuperAdmin ? 'on' : 'off';
  }
}

export default TenantContext;

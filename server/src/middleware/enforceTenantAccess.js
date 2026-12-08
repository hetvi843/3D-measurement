// ASC 3D Takeoff — `enforceTenantAccess` middleware + `assertSameTenant` helper.
//
// `resolveTenant` already scopes the query layer to one company. These guards add an
// explicit, auditable check for the cases scoping alone does not cover:
//
//   1. enforceTenantAccess(param) — when a tenant id arrives in the URL/body (e.g.
//      `/companies/:companyId/...`), reject early if it does not match the caller's
//      tenant. Stops a user from even *addressing* another tenant's namespace.
//
//   2. assertSameTenant(context, resource) — after loading a row by id, confirm it
//      belongs to the caller's tenant before acting on it. The belt to scoping's braces:
//      catches any query that slipped through without a tenant filter.
//
// SUPER_ADMIN bypasses both (it is cross-tenant by design).

import { CrossTenantAccessError } from '../tenancy/tenant.errors.js';
import { TenantContextError } from '../tenancy/tenant.errors.js';

/**
 * Reject a request whose `companyId` route param / body field targets another tenant.
 * @param {string} [param] name of the param/body field carrying the company id
 */
export function enforceTenantAccess(param = 'companyId') {
  return (req, _res, next) => {
    if (!req.tenant) {
      return next(new TenantContextError('resolveTenant must run before enforceTenantAccess'));
    }
    if (req.tenant.isSuperAdmin) return next();

    const target = req.params?.[param] ?? req.body?.[param];
    if (target == null) return next(); // nothing to check at this layer

    if (String(target) !== String(req.tenant.companyId)) {
      // Generic 403 (no existence disclosure).
      return next(new CrossTenantAccessError());
    }
    return next();
  };
}

/**
 * Assert that a freshly-loaded resource belongs to the caller's tenant. Call this right
 * after fetching any record by id. Throws CrossTenantAccessError on mismatch.
 *
 * @param {import('../tenancy/TenantContext.js').TenantContext} context
 * @param {{ companyId?: string|null } | null | undefined} resource
 */
export function assertSameTenant(context, resource) {
  if (!resource) return; // not found is handled by the caller (404)
  if (context.isSuperAdmin) return;
  if (resource.companyId !== context.companyId) {
    throw new CrossTenantAccessError();
  }
}

export default enforceTenantAccess;

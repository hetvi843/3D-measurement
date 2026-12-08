// ASC 3D Takeoff — `resolveTenant` middleware.
//
// Turns the authenticated principal (`req.auth`, from `authenticate`) into a concrete
// tenant binding for the request. After this runs, downstream handlers/repositories use:
//
//     req.tenant  — the TenantContext (who + which company)
//     req.db      — a Prisma client already scoped to that company (tenantClient)
//
// MUST run AFTER `authenticate`. For ordinary users the company comes from their token.
// A SUPER_ADMIN may optionally target a specific tenant with the `X-Company-Id` header
// (impersonation); without it they operate globally.

import { TenantContext } from '../tenancy/TenantContext.js';
import { tenantClient } from '../tenancy/tenantClient.js';
import { TenantContextError } from '../tenancy/tenant.errors.js';

export function resolveTenant(req, _res, next) {
  if (!req.auth) {
    return next(
      new TenantContextError('resolveTenant requires authenticate to run first')
    );
  }

  try {
    // Only a super admin may choose a company via header; ignored for everyone else.
    const impersonate =
      req.auth.isSuperAdmin && req.headers['x-company-id']
        ? String(req.headers['x-company-id'])
        : null;

    const context = TenantContext.fromAuth(req.auth, impersonate);
    req.tenant = context;
    // Per-request, app-layer scoped client. For an unscoped super admin this is the base
    // client; DB-layer RLS (via withRlsContext) remains the backstop in both cases.
    req.db = tenantClient(context);
    return next();
  } catch (err) {
    return next(err); // TenantContextError → 401 via errorHandler
  }
}

export default resolveTenant;

// ASC 3D Takeoff — `requireScopedTenant` middleware.
//
// Guards MUTATIONS against an unscoped tenant context. A SUPER_ADMIN acting globally
// (no company selected) has `req.tenant.isScoped === false`; for them the app-layer
// client does NOT stamp a companyId, so a create would violate the NOT NULL companyId
// column and surface as an unhandled Prisma error → HTTP 500.
//
// This converts that into a clear, intentional 400 BEFORE the request reaches Prisma.
// Reads (GET) are intentionally NOT guarded — a global super admin may legitimately
// read across tenants. A super admin who wants to mutate tenant data must scope the
// request to a company via the `X-Company-Id` header (impersonation, see resolveTenant).
//
// MUST run AFTER `resolveTenant` (needs `req.tenant`).

import { BadRequestError } from '../lib/AppError.js';

export function requireScopedTenant(req, _res, next) {
  if (!req.tenant || !req.tenant.isScoped) {
    return next(
      new BadRequestError(
        'A target company is required for this action. A super admin must select a ' +
          'company (send the X-Company-Id header) before creating or modifying tenant data.',
        { code: 'COMPANY_REQUIRED' }
      )
    );
  }
  return next();
}

// Router-level convenience: guard every non-GET (mutating) request while leaving reads
// open. Drop this in once after `authenticate, resolveTenant`.
export function guardTenantMutations(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }
  return requireScopedTenant(req, res, next);
}

export default requireScopedTenant;

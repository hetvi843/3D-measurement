// ASC 3D Takeoff — `requireRole` middleware.
//
// Role-based authorization. MUST run AFTER `authenticate` (it reads `req.auth`).
// SUPER_ADMIN is treated as a global override and passes every role gate. The role
// hierarchy mirrors the Prisma `Role` enum.

import { UnauthorizedError, ForbiddenError } from '../auth/auth.errors.js';

// Ordered most → least privileged (also the Prisma enum order).
export const ROLES = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'INSPECTOR', 'VIEWER'];

/**
 * Allow access only to the listed roles. SUPER_ADMIN always passes.
 *
 *   router.get('/admin', authenticate, requireRole('COMPANY_ADMIN'), handler)
 *
 * @param {...string} allowed one or more role names from ROLES
 */
export function requireRole(...allowed) {
  const allowedSet = new Set(allowed);
  return (req, _res, next) => {
    if (!req.auth) {
      // Programming error: route forgot `authenticate`. Fail closed.
      return next(new UnauthorizedError('Authentication required', 'NOT_AUTHENTICATED'));
    }
    if (req.auth.isSuperAdmin || allowedSet.has(req.auth.role)) {
      return next();
    }
    return next(new ForbiddenError('Insufficient role for this resource'));
  };
}

export default requireRole;

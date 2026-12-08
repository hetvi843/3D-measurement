// ASC 3D Takeoff — `authenticate` middleware.
//
// Guards protected routes. Extracts the Bearer access token, verifies it (stateless —
// no DB hit), and attaches a normalized principal to `req.auth`. Downstream code reads
// `req.auth.userId / companyId / role`. This is also where the per-request TENANT
// CONTEXT for RLS will be derived in the data-layer phase (companyId → the
// request-scoped Prisma client that runs `SET app.current_company`).

import { tokenService } from '../services/TokenService.js';
import { UnauthorizedError } from '../auth/auth.errors.js';

/**
 * Pull a Bearer token out of the Authorization header.
 * @returns {string|null}
 */
function extractBearer(req) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme === 'Bearer' && token) return token.trim();
  return null;
}

export function authenticate(req, _res, next) {
  const token = extractBearer(req);
  if (!token) {
    return next(new UnauthorizedError('Missing access token', 'MISSING_TOKEN'));
  }

  try {
    const claims = tokenService.verifyAccessToken(token);
    // Normalized principal — the rest of the app should depend on this shape, not on
    // raw JWT claim names.
    req.auth = {
      userId: claims.sub,
      companyId: claims.companyId ?? null,
      role: claims.role,
      isSuperAdmin: claims.role === 'SUPER_ADMIN',
    };
    return next();
  } catch (err) {
    return next(err); // typed UnauthorizedError → 401 via error handler
  }
}

export default authenticate;

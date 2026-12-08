// ASC 3D Takeoff — `fileAuthenticate` middleware.
//
// Variant of `authenticate` for binary file responses that are loaded by the browser via
// <img src> / <a href>, which cannot send an Authorization header. It therefore accepts the
// access token EITHER from the `Authorization: Bearer` header OR a `?token=` query param,
// then verifies it exactly like `authenticate` and attaches the same `req.auth` principal.
//
// Only use this for GET file routes. Mutations keep the strict header-only `authenticate`.

import { tokenService } from '../services/TokenService.js';
import { UnauthorizedError } from '../auth/auth.errors.js';

function extractToken(req) {
  const header = req.headers.authorization || '';
  const [scheme, headerToken] = header.split(' ');
  if (scheme === 'Bearer' && headerToken) return headerToken.trim();
  if (typeof req.query.token === 'string' && req.query.token) return req.query.token.trim();
  return null;
}

export function fileAuthenticate(req, _res, next) {
  const token = extractToken(req);
  if (!token) {
    return next(new UnauthorizedError('Missing access token', 'MISSING_TOKEN'));
  }
  try {
    const claims = tokenService.verifyAccessToken(token);
    req.auth = {
      userId: claims.sub,
      companyId: claims.companyId ?? null,
      role: claims.role,
      isSuperAdmin: claims.role === 'SUPER_ADMIN',
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

export default fileAuthenticate;

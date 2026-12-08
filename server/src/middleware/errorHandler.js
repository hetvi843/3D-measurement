// ASC 3D Takeoff — central error handler for the auth layer.
//
// Translates thrown errors into a consistent JSON envelope:
//   { error: { code, message, details? } }
// Typed AppErrors (auth, tenancy, domain) expose their message + code; anything else is
// masked as a 500 so internals never leak. Mount this LAST, after all routes.

import { AppError } from '../lib/AppError.js';

// eslint-disable-next-line no-unused-vars -- Express needs the 4-arg signature
export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    const body = { error: { code: err.code, message: err.message } };
    if (err.details) body.error.details = err.details;
    return res.status(err.status).json(body);
  }

  // Unknown/unexpected: log server-side, return an opaque 500.
  console.error('[auth] Unhandled error:', err);
  return res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
  });
}

export default errorHandler;

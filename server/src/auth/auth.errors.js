// ASC 3D Takeoff — typed authentication errors.
//
// These carry an HTTP status + stable machine `code` so the controller/error handler can
// translate them into a consistent JSON shape without leaking internals. Auth failures
// deliberately use generic messages (no "user not found" vs "wrong password" distinction)
// to avoid account enumeration.
//
// AuthError extends the shared AppError so auth, tenancy, and domain errors all flow
// through one error handler with the same envelope.

import { AppError } from '../lib/AppError.js';

export class AuthError extends AppError {
  constructor(message, { status = 401, code = 'AUTH_ERROR' } = {}) {
    super(message, { status, code, expose: true });
    this.name = 'AuthError';
  }
}

// 401 — credentials/token rejected. Generic on purpose (anti-enumeration).
export class InvalidCredentialsError extends AuthError {
  constructor(message = 'Invalid email or password') {
    super(message, { status: 401, code: 'INVALID_CREDENTIALS' });
    this.name = 'InvalidCredentialsError';
  }
}

// 401 — missing/expired/invalid access token.
export class UnauthorizedError extends AuthError {
  constructor(message = 'Authentication required', code = 'UNAUTHORIZED') {
    super(message, { status: 401, code });
    this.name = 'UnauthorizedError';
  }
}

// 401 — refresh token missing / expired / revoked / reused.
export class InvalidTokenError extends AuthError {
  constructor(message = 'Invalid or expired session', code = 'INVALID_TOKEN') {
    super(message, { status: 401, code });
    this.name = 'InvalidTokenError';
  }
}

// 403 — authenticated but not allowed (role check failed, inactive account).
export class ForbiddenError extends AuthError {
  constructor(message = 'You do not have permission to perform this action') {
    super(message, { status: 403, code: 'FORBIDDEN' });
    this.name = 'ForbiddenError';
  }
}

// 400 — request body failed validation.
export class ValidationError extends AuthError {
  constructor(message = 'Validation failed', details = undefined) {
    super(message, { status: 400, code: 'VALIDATION_ERROR' });
    this.name = 'ValidationError';
    this.details = details;
  }
}

// ASC 3D Takeoff — application error base.
//
// One base class for every "expected" error the API can produce. Carrying an HTTP
// `status` + stable machine `code` lets the central errorHandler render a consistent
// `{ error: { code, message, details? } }` envelope without each layer knowing about
// Express. `expose: true` marks the message as safe to send to the client; anything that
// is NOT an AppError is treated as an unexpected 500 and masked.
//
// AuthError (auth/auth.errors.js) and the tenancy errors extend this, so auth, tenancy,
// and domain modules all share one error contract.

export class AppError extends Error {
  constructor(message, { status = 500, code = 'APP_ERROR', expose = true, details } = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.expose = expose;
    if (details !== undefined) this.details = details;
  }
}

// 404 — the requested resource does not exist (within the caller's visible scope).
export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', code = 'NOT_FOUND') {
    super(message, { status: 404, code });
    this.name = 'NotFoundError';
  }
}

// 409 — the request conflicts with current state (e.g. a unique constraint).
export class ConflictError extends AppError {
  constructor(message = 'Resource already exists', { code = 'CONFLICT', details } = {}) {
    super(message, { status: 409, code, details });
    this.name = 'ConflictError';
  }
}

// 400 — malformed request that is not a schema-validation failure.
export class BadRequestError extends AppError {
  constructor(message = 'Bad request', { code = 'BAD_REQUEST', details } = {}) {
    super(message, { status: 400, code, details });
    this.name = 'BadRequestError';
  }
}

export default AppError;

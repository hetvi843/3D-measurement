// ASC 3D Takeoff — typed multi-tenancy errors.
//
// Reuse the auth error base so the central errorHandler renders them with the same
// `{ error: { code, message } }` envelope and correct HTTP status.

import { AuthError } from '../auth/auth.errors.js';

// 403 — a request tried to read/write a resource outside its tenant. The message is
// intentionally generic so it cannot be used to probe which ids exist in other tenants.
export class CrossTenantAccessError extends AuthError {
  constructor(message = 'Resource not found') {
    // 404-style message, 403 status: we neither confirm the resource exists nor allow it.
    super(message, { status: 403, code: 'CROSS_TENANT_ACCESS' });
    this.name = 'CrossTenantAccessError';
  }
}

// 400/401 — the request reached a tenant-scoped layer without a usable tenant context
// (e.g. resolveTenant ran before authenticate, or a non-super-admin user with no company).
export class TenantContextError extends AuthError {
  constructor(message = 'Tenant context is required', code = 'NO_TENANT_CONTEXT') {
    super(message, { status: 401, code });
    this.name = 'TenantContextError';
  }
}

// ASC 3D Takeoff — tenancy module barrel.
//
// Single import surface for the multi-tenancy layer:
//
//     import { TenantContext, tenantClient, withRlsContext } from './src/tenancy/index.js';
//
// See docs/MULTITENANCY_IMPLEMENTATION.md for the full strategy.

export { TenantContext } from './TenantContext.js';
export { tenantClient } from './tenantClient.js';
export { withRlsContext, scopedTransaction } from './withRlsContext.js';
export { CrossTenantAccessError, TenantContextError } from './tenant.errors.js';

export { resolveTenant } from '../middleware/resolveTenant.js';
export { enforceTenantAccess, assertSameTenant } from '../middleware/enforceTenantAccess.js';

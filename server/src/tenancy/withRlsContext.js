// ASC 3D Takeoff — database-layer tenant binding (PostgreSQL RLS).
//
// `withRlsContext(context, fn)` runs `fn` inside a transaction whose connection has the
// tenant GUCs set, so the Row-Level Security policies installed in migration
// 0002_rls_policies take effect for every statement `fn` issues:
//
//     SET LOCAL app.current_company = '<companyId>';
//     SET LOCAL app.is_super_admin  = 'on' | 'off';
//
// Implemented with `set_config(name, value, is_local := true)` so the settings are scoped
// to the transaction and are released automatically when it ends — no leakage onto the
// next request that reuses the pooled connection. `is_local = true` is the critical bit.
//
// IMPORTANT: RLS only actually filters when the app connects as the dedicated
// NON-superuser, NON-owner role (`app_user` — see docs/DATABASE_BOOTSTRAP.md). Superuser
// / table-owner connections BYPASS RLS, which is correct for migrations and seeding but
// means this wrapper is a NO-OP guard there. This phase only WIRES the strategy; nothing
// is executed and no DB role is changed.

import { prisma } from '../lib/prisma.js';
import { tenantClient } from './tenantClient.js';

/**
 * Execute `fn` with the tenant context bound on the database connection (RLS active).
 *
 * @template T
 * @param {import('./TenantContext.js').TenantContext} context
 * @param {(tx: import('@prisma/client').Prisma.TransactionClient) => Promise<T>} fn
 * @param {import('@prisma/client').PrismaClient} [client]
 * @returns {Promise<T>}
 */
export function withRlsContext(context, fn, client = prisma) {
  return client.$transaction(async (tx) => {
    // Parameterized: companyId/flags are bound, never string-concatenated into SQL.
    await tx.$executeRaw`SELECT set_config('app.current_company', ${context.rlsCompanyValue}, true)`;
    await tx.$executeRaw`SELECT set_config('app.is_super_admin', ${context.rlsSuperAdminValue}, true)`;
    return fn(tx);
  });
}

/**
 * The canonical way for a repository to run tenant-scoped work: both isolation layers at
 * once. The callback receives a transaction client that is (a) RLS-bound on its connection
 * AND (b) auto-injects companyId at the application layer.
 *
 *     return scopedTransaction(context, (db) =>
 *       db.building.findMany({ where: { deletedAt: null } })
 *     );
 *
 * Ordering matters: `$extends` is applied FIRST (on the base client), then the extended
 * client's own `$transaction` is opened. A Prisma transaction client has no `$extends`,
 * so the extension must wrap the client before the transaction — the `tx` handed to `fn`
 * is then extension-aware, so companyId injection applies inside the RLS-bound transaction.
 *
 * @template T
 * @param {import('./TenantContext.js').TenantContext} context
 * @param {(db: import('@prisma/client').Prisma.TransactionClient) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export function scopedTransaction(context, fn) {
  const extended = tenantClient(context); // app-layer client (or base, if unscoped)
  // Run the GUC-setting transaction ON the extended client so `tx` carries the extension.
  return withRlsContext(context, fn, extended);
}

export default withRlsContext;

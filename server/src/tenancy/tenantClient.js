// ASC 3D Takeoff — application-layer tenant scoping (Prisma client extension).
//
// `tenantClient(context)` returns a Prisma client that AUTOMATICALLY constrains every
// query to the caller's company. This is the PRIMARY (application-layer) half of tenant
// isolation; PostgreSQL Row-Level Security (see withRlsContext.js + migration 0002) is
// the independent backstop. Two layers, neither trusted to be the only one.
//
// How it scopes, per model:
//   • company-scoped (have a `companyId` column) → inject `companyId = <tenant>`
//   • company (the tenant root)                  → inject `id = <tenant>`
//   • asset_categories (nullable companyId)      → reads see global(NULL)+own; writes own
//   • refresh_tokens (no tenant key)             → never scoped (auth-only table)
//
// Enforced convention (defense in depth): tenant data must be read/written through the
// FILTER forms (findFirst / findMany / updateMany / deleteMany), never the
// unique-key forms (findUnique / update / delete / upsert). Those take a *unique* where
// that Prisma will not let us extend with companyId, so they are GUARDED here — calling
// them on a scoped model throws, steering code to the safe forms. See repository examples.

import { prisma } from '../lib/prisma.js';
import { TenantContextError } from './tenant.errors.js';

// --- model classification (keys are lowercased Prisma model names) ---------
const COMPANY_SCOPED = new Set([
  'companysettings', 'user', 'project', 'building', 'buildingphoto', 'floor',
  'document', 'asset', 'assetlifecycleevent', 'assessment', 'measurement',
  'assessmentreport', 'reservefundplan', 'reservefunditem',
  // A company's private rename/unpublish of a GLOBAL building element type. Always owned by one
  // company (never global itself), so it is scoped like any other tenant row.
  'buildingelementtypeoverride',
]);
const SELF_KEYED = new Set(['company']); // tenant key is the row's own id
// NULL companyId == global lookup (reads see global + own; writes are scoped to own tenant).
//
// All THREE levels of the building ontology belong here, not just the middle one. The DB-layer
// RLS policies for building_categories and building_element_subtypes already admit global rows
// ("companyId IS NULL OR companyId = app_current_company()"), but this app-layer filter was
// only listing buildingelementtype — so a scoped tenant's reads of the other two levels were
// narrowed to `companyId = <tenant>` and the seeded GLOBAL categories and subtypes came back
// empty. That silently emptied the category grouping and the subtype dropdown for every
// non-super-admin, and it would have left AI classification with no ontology to classify into.
const SHARED_OPTIONAL = new Set([
  'assetcategory', 'assettype', 'assetcondition', 'manufacturer',
  'buildingcategory', 'buildingelementtype', 'buildingelementsubtype',
]);
const UNSCOPED = new Set(['refreshtoken']); // intentionally not tenant-scoped

// --- operation classification ----------------------------------------------
const FILTER_OPS = new Set([
  'findFirst', 'findFirstOrThrow', 'findMany',
  'updateMany', 'deleteMany', 'count', 'aggregate', 'groupBy',
]);
const UNIQUE_OPS = new Set([
  'findUnique', 'findUniqueOrThrow', 'update', 'delete', 'upsert',
]);
const CREATE_OPS = new Set(['create', 'createMany']);

const mergeWhere = (where, filter) => (where ? { AND: [where, filter] } : filter);

/**
 * Wrap the base Prisma client so all queries are scoped to `context.companyId`.
 * When the context is unscoped (a SUPER_ADMIN acting globally) the base client is
 * returned untouched — DB-layer RLS (is_super_admin=on) is then the sole filter.
 *
 * @param {import('./TenantContext.js').TenantContext} context
 * @param {import('@prisma/client').PrismaClient} [base]
 * @returns {import('@prisma/client').PrismaClient}
 */
export function tenantClient(context, base = prisma) {
  if (!context || !context.isScoped) return base;
  const companyId = context.companyId;

  // Force the tenant's companyId onto created rows (ignore any client-supplied value so
  // a caller can never plant a row in another tenant).
  const stamp = (data, key) =>
    SELF_KEYED.has(key) ? data : { ...data, companyId };

  return base.$extends({
    name: 'tenant-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const key = model.toLowerCase();
          if (UNSCOPED.has(key)) return query(args);

          // --- unique-key operations: guarded (see header) -----------------
          if (UNIQUE_OPS.has(operation)) {
            throw new TenantContextError(
              `${operation} is not allowed on tenant model "${model}". Use the filtered ` +
                `form (findFirst / updateMany / deleteMany) so companyId is enforced.`,
              'UNSAFE_TENANT_OPERATION'
            );
          }

          // --- create / createMany: stamp companyId ------------------------
          if (CREATE_OPS.has(operation)) {
            if (operation === 'create') {
              args.data = stamp(args.data ?? {}, key);
            } else if (Array.isArray(args.data)) {
              args.data = args.data.map((d) => stamp(d ?? {}, key));
            } else {
              args.data = stamp(args.data ?? {}, key);
            }
            return query(args);
          }

          // --- filter operations: inject the tenant predicate --------------
          if (FILTER_OPS.has(operation)) {
            let filter;
            if (SELF_KEYED.has(key)) {
              filter = { id: companyId };
            } else if (SHARED_OPTIONAL.has(key)) {
              // Reads also see global rows; mutations stay tenant-only.
              const isRead = operation.startsWith('find') ||
                operation === 'count' || operation === 'aggregate' ||
                operation === 'groupBy';
              filter = isRead
                ? { OR: [{ companyId }, { companyId: null }] }
                : { companyId };
            } else {
              filter = { companyId };
            }
            args.where = mergeWhere(args.where, filter);
            return query(args);
          }

          // Unknown/other operations: pass through unchanged.
          return query(args);
        },
      },
    },
  });
}

export default tenantClient;

# Multi-Tenancy Implementation

ASC 3D Takeoff — Multi-Tenancy Foundation

> Status: **source code + architecture only.** No migrations, Prisma commands, Docker, DB
> connections, or deployments were run in this phase. The RLS policies referenced here
> already exist as SQL in `server/prisma/migrations/0002_rls_policies/migration.sql`;
> this phase wires the *application* to them but executes nothing.

This document is the authoritative implementation guide. It builds on the data model
(`server/prisma/schema.prisma`), the RLS migration (`0002_rls_policies`), and the
Authentication Foundation (`docs/AUTHENTICATION_ARCHITECTURE.md`). It supersedes the
high-level sketch in `docs/MULTITENANCY_PLAN.md`.

---

## 1. Model: shared database, shared schema

One PostgreSQL database, one schema, all tenants. Every tenant-scoped table carries a
`companyId` column; **Company is the tenant**. This is the lowest-operational-overhead
model and is safe here because isolation is enforced by **two independent layers**:

| Layer | Where | What it does | Failure mode it covers |
| --- | --- | --- | --- |
| **Application** | `tenantClient` (Prisma `$extends`) | Auto-injects `companyId` into every query / stamps it on every insert | The common path: ordinary repository/handler code |
| **Database** | PostgreSQL **RLS** (`withRlsContext` + migration 0002) | Policies filter rows by `app.current_company`; `WITH CHECK` blocks cross-tenant writes | A raw query, a missed filter, an ORM bug, a SQL injection |

Neither layer is trusted to be the only one. A bug in app-layer scoping is caught by RLS;
RLS being bypassed in development (superuser connection) is caught by app-layer scoping.

```
Request
  → authenticate            (req.auth: userId, companyId, role, isSuperAdmin)
  → resolveTenant           (req.tenant: TenantContext;  req.db: scoped Prisma client)
  → enforceTenantAccess     (optional: reject foreign :companyId in the URL/body)
  → handler → repository
        → scopedTransaction(context, db => …)
              ├─ DB layer : SET app.current_company / app.is_super_admin  (RLS active)
              └─ App layer: tenantClient injects companyId into every statement
```

---

## 2. Components

| File | Responsibility |
| --- | --- |
| `src/tenancy/TenantContext.js` | Immutable per-request value object (`companyId`, `userId`, `role`, `isSuperAdmin`). Built by `TenantContext.fromAuth(req.auth)`. |
| `src/tenancy/tenantClient.js` | Prisma extension that injects `companyId` (app layer). Guards unsafe unique-key ops. |
| `src/tenancy/withRlsContext.js` | Runs work in a transaction with the tenant GUCs set (DB layer). Exposes `scopedTransaction` = both layers at once. |
| `src/tenancy/tenant.errors.js` | `CrossTenantAccessError` (403), `TenantContextError` (401). |
| `src/middleware/resolveTenant.js` | Derives `req.tenant` + `req.db` from `req.auth`. |
| `src/middleware/enforceTenantAccess.js` | Route guard for `:companyId` params + `assertSameTenant(context, resource)` helper. |
| `src/repositories/CompanyRepository.js` | Company-scoped query examples. |
| `src/repositories/BuildingRepository.js` | Building-scoped query examples. |
| `src/repositories/AssessmentRepository.js` | Assessment-scoped query examples. |

### TenantContext

Single source of truth for "who + which tenant". Rules, all in `fromAuth`:

- A non-super-admin **must** have a `companyId` (else `TenantContextError`).
- A `SUPER_ADMIN` has no required company: by default operates **globally**
  (`companyId = null`, `isScoped = false`), or may target one tenant via the
  `X-Company-Id` header (impersonation), after which they behave like a tenant user.
- Exposes `rlsCompanyValue` / `rlsSuperAdminValue` for the GUCs.

---

## 3. Application layer — `tenantClient`

`tenantClient(context)` returns a `prisma.$extends` client that rewrites every operation:

- **Filter ops** (`findFirst`, `findMany`, `updateMany`, `deleteMany`, `count`,
  `aggregate`, `groupBy`) → merge `{ companyId }` into `where` via `AND`.
- **Create ops** (`create`, `createMany`) → **stamp** `companyId` from the context,
  overriding any client-supplied value (you cannot insert into another tenant).
- **Unique-key ops** (`findUnique`, `update`, `delete`, `upsert`) → **guarded/blocked**.
  Their `where` only accepts unique fields, so `companyId` cannot be added safely. The
  client throws `UNSAFE_TENANT_OPERATION`, steering code to the filter forms
  (`findFirst` / `updateMany` / `deleteMany`). This is why the repositories never call
  `findUnique` for tenant data.

Per-model behavior:

| Model class | Models | Behavior |
| --- | --- | --- |
| company-scoped | users, buildings, assets, assessments, reports, … | inject `companyId = <tenant>` |
| self-keyed | `company` | inject `id = <tenant>` |
| shared-optional | `asset_categories` (nullable companyId) | reads see own **+ global(NULL)**; writes own only |
| unscoped | `refresh_tokens` | never scoped (auth-only, pre-tenant) |

For an **unscoped super admin**, `tenantClient` returns the base client unchanged — the DB
layer (`is_super_admin = on`) is then the sole filter.

---

## 4. Database layer — `withRlsContext` / RLS

`withRlsContext(context, fn)` opens a transaction and binds the tenant on the connection:

```js
await tx.$executeRaw`SELECT set_config('app.current_company', ${context.rlsCompanyValue}, true)`;
await tx.$executeRaw`SELECT set_config('app.is_super_admin',  ${context.rlsSuperAdminValue}, true)`;
return fn(tx);
```

`set_config(…, true)` makes the setting **transaction-local**, so it is released when the
transaction ends and can never leak onto the next request that reuses the pooled
connection. These two GUCs drive the policies already installed in migration 0002, e.g.:

```sql
CREATE POLICY tenant_isolation ON "buildings"
  USING      (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());
```

`USING` filters reads/updates/deletes; `WITH CHECK` rejects inserts/updates that would
place a row in another tenant.

`scopedTransaction(context, fn)` is the repository entry point — it runs `fn` inside
`withRlsContext` AND hands it a `tenantClient`, so both layers apply to every statement.

> **RLS only bites for the dedicated app role.** Superusers and the table owner BYPASS
> RLS (correct for migrations/seeding). Production must connect as the non-superuser
> `app_user` (see §7 and `docs/DATABASE_BOOTSTRAP.md`). In local dev against the owner
> role, RLS is a no-op and **app-layer scoping carries isolation** — exactly why both
> layers exist.

---

## 5. Middleware

```js
import { authenticate } from './src/middleware/authenticate.js';
import { resolveTenant } from './src/middleware/resolveTenant.js';
import { enforceTenantAccess } from './src/middleware/enforceTenantAccess.js';

// Tenant-scoped API surface:
app.use('/api', authenticate, resolveTenant);

// A route that takes a tenant id in the path:
router.get(
  '/companies/:companyId/buildings',
  enforceTenantAccess('companyId'),   // reject foreign tenant id up front
  listBuildingsHandler,               // uses req.tenant / repositories
);
```

- **`resolveTenant`** (after `authenticate`): builds `req.tenant` and a scoped `req.db`.
- **`enforceTenantAccess(param)`**: when a tenant id appears in the URL/body, 403s if it
  is not the caller's (super admin bypasses). Stops a user even *addressing* another
  tenant's namespace before any query runs.
- **`assertSameTenant(context, resource)`**: call after loading a row by id to assert
  ownership — the auditable backstop to scoping.

---

## 6. How `companyId` is enforced — by entity

Across all five required entities the mechanism is identical because every table carries
`companyId`; only the parent chain differs. In each example `companyId` is **never written
in the query body** — it is injected by `tenantClient` and re-enforced by RLS.

### Users
```js
// List users in the caller's company. SUPER_ADMIN rows (companyId = NULL) are invisible
// to a tenant because the injected `companyId = <tenant>` excludes NULLs.
scopedTransaction(ctx, (db) => db.user.findMany({ where: { isActive: true } }));
// → SELECT … FROM users WHERE "isActive" AND "companyId" = $ctx
// (Login/refresh deliberately use the UNSCOPED auth client — they run before a tenant
//  context exists and must look users up by email across tenants.)
```

### Buildings
```js
scopedTransaction(ctx, (db) => db.building.findFirst({ where: { id: buildingId } }));
// → … WHERE "id" = $buildingId AND "companyId" = $ctx
// A foreign buildingId yields no row → 404, never another tenant's building.
```

### Assets
```js
scopedTransaction(ctx, (db) =>
  db.asset.findMany({ where: { buildingId, status: 'NEEDS_REPLACEMENT' } }));
// → … WHERE "buildingId" = $b AND "status" = … AND "companyId" = $ctx
// buildingId is an untrusted filter; companyId injection is what isolates.
```

### Assessments
```js
scopedTransaction(ctx, (db) =>
  db.assessment.create({ data: { buildingId, title, assessmentYear } }));
// companyId STAMPED from ctx (any supplied value overridden); RLS WITH CHECK also rejects
// a row whose companyId ≠ bound tenant.
```

### Reports (`assessment_reports`)
```js
scopedTransaction(ctx, (db) =>
  db.assessmentReport.findMany({ where: { assessmentId } }));
// → … WHERE "assessmentId" = $a AND "companyId" = $ctx
// Even addressing a report by a known id cannot cross tenants.
```

**Write attempt across tenants** (e.g. a forged `companyId` in a create payload): the app
layer overwrites it with the caller's tenant; if app-layer were bypassed, the RLS
`WITH CHECK` rejects the insert. Two independent stops.

---

## 7. PostgreSQL RLS integration strategy (NOT executed)

The policies exist (`0002_rls_policies`). To make them *enforce* in a running system —
**all deferred to a future ops phase; nothing here is run now**:

1. **Create the application role** — a dedicated `app_user` that is **NOT** a superuser and
   **NOT** the table owner (superuser/owner bypass RLS). Grant it CRUD on the app tables
   only. Procedure: `docs/DATABASE_BOOTSTRAP.md`.
2. **Point the app at `app_user`** — set `DATABASE_URL` to connect as `app_user`
   (migrations/seeding keep using the privileged role). See `server/.env.example`.
3. **Bind context per request** — already implemented: `withRlsContext` /
   `scopedTransaction` issue `SET LOCAL app.current_company` + `app.is_super_admin` at the
   start of each transaction. No app code change needed when the role flips.
4. **Verify isolation** (future test phase, run only in a disposable DB): as `app_user`,
   confirm that without a set GUC queries return nothing, that a set company sees only its
   rows, that `WITH CHECK` blocks a cross-tenant insert, and that `is_super_admin = on`
   sees all. (`refresh_tokens` is intentionally outside RLS.)
5. **Connection pooling note** — because the GUC is `LOCAL`, transaction pooling (PgBouncer
   `transaction` mode) is safe. Never set the GUC outside a transaction with session
   pooling, or it could bleed across requests.

Migration/seed connections must remain on the privileged role so they can write global
rows (NULL-company asset categories, the cross-tenant SUPER_ADMIN) — RLS bypass there is
intended.

---

## 8. Edge cases & rules

- **Super admin, global**: `isScoped = false` → `tenantClient` is the base client, RLS
  `is_super_admin = on`. Company-scoped repositories are not meaningful until the admin
  selects a tenant (`X-Company-Id`); document handlers should require it where relevant.
- **`asset_categories`**: global rows (`companyId = NULL`) are readable by every tenant
  (shared lookups); a tenant's custom categories are private. Writes are tenant-only.
- **`refresh_tokens`**: no `companyId`; excluded from RLS and from `tenantClient`. Only the
  auth layer touches it, before any tenant context exists.
- **Soft deletes**: `deletedAt IS NULL` is a business filter, **orthogonal** to tenancy —
  always combine both (`{ deletedAt: null }` + injected `companyId`).
- **Unique-key ops blocked** on tenant models by design — use `findFirst` / `updateMany` /
  `deleteMany` (the repositories model this).

---

## 9. Out of scope (this phase)

No UI, no deployment, no execution. Future work: per-tenant rate limiting, tenant-aware
audit logging, project-level sub-scoping (`MULTITENANCY_PLAN.md` "Future"), automated RLS
isolation tests, and wiring the tenant-scoped router into `server.js` alongside the
existing AI endpoints.

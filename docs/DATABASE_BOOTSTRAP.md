# Database Bootstrap

How the ASC 3D Takeoff PostgreSQL database is provisioned and secured. This covers the
**database foundation only** — authentication, tenant middleware, and API wiring come in
the next phase.

## Stack

- **PostgreSQL 16** (on the VPS `takeoff.asccreative.com` in production; Docker locally)
- **Prisma ORM** (`server/prisma/schema.prisma`)
- **Tenant isolation:** app-layer (Prisma extension, next phase) **+ PostgreSQL Row-Level
  Security** (installed now in migration `0002_rls_policies`)
- **Password hashing:** Argon2id (project standard; bcrypt is not used)

## Roles: why two database users matter

RLS in `0002_rls_policies` uses `ENABLE` + `FORCE ROW LEVEL SECURITY`. Postgres rules:

- **Superusers and `BYPASSRLS` roles ignore RLS entirely.**
- The **table owner** ignores RLS unless `FORCE` is set (we set `FORCE`, so even the owner
  is subject — except superusers, who always bypass).

Therefore use **two roles**:

| Role | Used by | RLS behavior |
|------|---------|--------------|
| **Owner / admin** (e.g. `postgres` or `asc_owner`) | migrations, seeding, backups | Bypasses RLS (superuser) — required, because seeding writes global rows and the cross-tenant SUPER_ADMIN |
| **`app_user`** (NON-superuser, NO `BYPASSRLS`) | the running application | Subject to RLS — isolation actually takes effect |

> In local Docker dev the default connection is the `postgres`/owner superuser, so RLS is
> bypassed and you won't see isolation errors. That's expected for convenience. To
> exercise RLS locally, create and connect as `app_user` (below).

### Create the application role (run once, as the owner)

```sql
-- Least-privilege runtime role. RLS policies apply to it.
CREATE ROLE app_user LOGIN PASSWORD 'STRONG_PASSWORD';
GRANT CONNECT ON DATABASE asc_takeoff TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;

-- Table/sequence privileges (DML only — never DDL for the app role).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;

-- Make future tables created by the owner automatically grant to app_user.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_user;
```

The application connects with `DATABASE_URL=postgresql://app_user:...`. The per-request
tenant context (`SET app.current_company = '<uuid>'`) is wired up in the Auth &
Multi-Tenancy phase; the policies are already in place waiting for it.

## Extensions

`0001_init` runs `CREATE EXTENSION IF NOT EXISTS "pgcrypto";` (for `gen_random_uuid()` if
we move UUID generation DB-side later). No other extensions are required.

## What the migrations install

- `0001_init` — all enums, tables (snake_case names), foreign keys with explicit
  `ON DELETE` behavior, unique constraints, and composite indexes.
- `0002_rls_policies` — `app_current_company()` / `app_is_super_admin()` helper
  functions, `tenant_isolation` policies on every tenant-scoped table, and partial
  indexes (`WHERE "deletedAt" IS NULL`) for fast active-row lookups.

`refresh_tokens` is intentionally excluded from tenant RLS (it has no `companyId`; it is
owned per-user and queried by the auth service before a tenant context exists).

## Production notes (VPS)

- Run Postgres as a Docker service with a **named volume** for data and a **separate
  volume** for uploaded documents/photos (the `storageKey` files).
- Application connects as `app_user`; migrations/seed run as the owner.
- Nightly `pg_dump` to a separate disk / off-box with retention, plus a **tested restore**
  procedure (single VPS = backups are the only safety net).

See `MIGRATION_EXECUTION.md` for commands and `LOCAL_DEV_SETUP.md` for the local workflow.

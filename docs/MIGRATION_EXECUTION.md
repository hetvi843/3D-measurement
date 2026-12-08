# Migration Execution

Commands for applying and managing the Prisma migrations in
`server/prisma/migrations/`. Run everything from the `server/` directory.

## Migration set

| Migration | Contents |
|-----------|----------|
| `0001_init` | pgcrypto extension, all enums, tables, FKs, unique constraints, indexes |
| `0002_rls_policies` | RLS helper functions, `tenant_isolation` policies, soft-delete partial indexes |

Both are plain SQL tracked by Prisma. `0001_init` was generated from the schema by the
Prisma engine; `0002_rls_policies` is hand-authored (RLS cannot be expressed in
`schema.prisma`).

## Pending Schema Changes

> ⚠️ The fields below have been edited into `server/prisma/schema.prisma` (source code) for
> the Assessment Management module but are **NOT yet applied**. No migration has been
> generated and the Prisma client has **not** been regenerated. Until both steps run, code
> paths that touch these fields will fail at runtime. **Pending migration** and **pending
> `prisma generate`.**

| Change | Type | Status |
|--------|------|--------|
| `Assessment.assessmentType` | new column — `String?` (nullable) | ⏳ pending migration · pending `prisma generate` |
| `Assessment.findings` | new column — `String?` (nullable) | ⏳ pending migration · pending `prisma generate` |
| `Assessment.recommendations` | new column — `String?` (nullable) | ⏳ pending migration · pending `prisma generate` |
| `Assessment.overallCondition` | new column — `Int?` (nullable, 1–5) | ⏳ pending migration · pending `prisma generate` |
| `ReportStatus.ARCHIVED` | new enum value | ⏳ pending migration · pending `prisma generate` |

All four columns are nullable, so the migration is **additive** and backwards-compatible
with existing rows. No RLS policy change is needed (the columns live on the already-policied
`assessments` table; the enum value extends an existing type).

Representative SQL (the canonical migration must be produced via the Prisma flow in
[Adding future migrations](#adding-future-migrations) — do **not** hand-apply this):

```sql
ALTER TABLE "assessments" ADD COLUMN "assessmentType"   TEXT;
ALTER TABLE "assessments" ADD COLUMN "findings"         TEXT;
ALTER TABLE "assessments" ADD COLUMN "recommendations"  TEXT;
ALTER TABLE "assessments" ADD COLUMN "overallCondition" INTEGER;

ALTER TYPE "ReportStatus" ADD VALUE 'ARCHIVED';
```

To clear this section: generate the migration (`npm run prisma:migrate -- --name
assessment_fields`), regenerate the client (`npm run prisma:generate`), commit the SQL, then
move the row(s) from "pending" once applied. See also `docs/ASSESSMENT_MANAGEMENT.md`.

## Prerequisites

1. A running PostgreSQL (see `LOCAL_DEV_SETUP.md` for the Docker DB).
2. `server/.env` with a valid `DATABASE_URL` (copy from `server/.env.example`).
3. Migrations run as the **owner/superuser** role (DDL + RLS setup require it).

## Development

```bash
# Apply all pending migrations to your dev database.
npx prisma migrate deploy

# OR, the interactive dev flow (also re-generates the client; prompts on drift):
npm run prisma:migrate        # = prisma migrate dev

# Regenerate the Prisma client after schema changes:
npm run prisma:generate

# Inspect data:
npm run prisma:studio
```

### Reset (DESTRUCTIVE — drops and recreates everything, then re-seeds)

```bash
npm run db:reset              # = prisma migrate reset
```

Use this freely in local dev. **Never** against staging/production.

## Seeding

```bash
npm run db:seed
```

Idempotent. Requires `SEED_SUPERADMIN_EMAIL` / `SEED_SUPERADMIN_PASSWORD` in `server/.env`
to create the bootstrap super admin. Seeds global asset categories always; the dev sample
tenant only when `NODE_ENV !== production`. Run seeding with the **owner** connection (it
bypasses RLS to write global + cross-tenant rows).

## Production (VPS)

```bash
# 1. Back up first — always.
pg_dump "$DATABASE_URL" -Fc -f backup_$(date +%Y%m%d_%H%M%S).dump

# 2. Apply migrations (non-interactive, no schema drift, no client gen needed at runtime).
npx prisma migrate deploy

# 3. Seed reference data (safe/idempotent). NODE_ENV=production skips the sample tenant.
NODE_ENV=production npm run db:seed
```

- Use `migrate deploy` in production — **never** `migrate dev` or `db push`.
- Migrations run inside transactions; `0002` is reversible if you need to roll back RLS.
- After `migrate deploy`, the runtime app connects as `app_user` (not the owner).

## Adding future migrations

1. Edit `schema.prisma`.
2. `npm run prisma:migrate -- --name <change_name>` to generate the next numbered folder.
3. If the change needs RLS/partial-index/raw SQL, add a follow-up hand-written migration
   (mirror the `0002` pattern) so policies stay in sync with new tenant tables.
4. Commit the generated SQL. Review before deploying.

## Verifying

```bash
npx prisma validate                 # schema is well-formed
npx prisma migrate status           # which migrations are applied
```

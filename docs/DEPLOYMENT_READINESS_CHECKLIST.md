# Deployment Readiness Checklist

Pre-deployment gate for ASC 3D Takeoff. Work through every section before promoting a build
to staging/production. Items marked ⏳ are **blockers** until resolved.

## Pending Schema Changes

> ⚠️ These fields exist in `server/prisma/schema.prisma` (source code) for the Assessment
> Management module but have **NOT been migrated or generated**. The application will fail at
> runtime on any code path that reads/writes them until both steps below are done. Treat this
> as a **deployment blocker**.

| Change | Type | Pending migration | Pending `prisma generate` |
|--------|------|:---:|:---:|
| `Assessment.assessmentType` | new column — `String?` (nullable) | ⏳ | ⏳ |
| `Assessment.findings` | new column — `String?` (nullable) | ⏳ | ⏳ |
| `Assessment.recommendations` | new column — `String?` (nullable) | ⏳ | ⏳ |
| `Assessment.overallCondition` | new column — `Int?` (nullable, 1–5) | ⏳ | ⏳ |
| `ReportStatus.ARCHIVED` | new enum value | ⏳ | ⏳ |

**Notes**

- All four columns are nullable → the migration is **additive** and backwards-compatible.
- No RLS change required (columns are on the already-policied `assessments` table; the enum
  value extends an existing type).
- Representative SQL and the exact resolution steps are in
  [`docs/MIGRATION_EXECUTION.md` → Pending Schema Changes](MIGRATION_EXECUTION.md#pending-schema-changes).

**To clear (do NOT hand-apply SQL):**

1. `npm run prisma:migrate -- --name assessment_fields` — generate the numbered migration.
2. `npm run prisma:generate` — regenerate the Prisma client.
3. Commit the generated SQL; review before deploying.
4. `npx prisma migrate deploy` on the target environment.
5. Move the rows above out of "pending" once applied.

## Database & migrations

- [ ] **Pending Schema Changes above are resolved** (migration generated + client regenerated).
- [ ] `npx prisma validate` passes.
- [ ] `npx prisma migrate status` shows no un-applied migrations on the target.
- [ ] Database backup taken (`pg_dump`) immediately before `migrate deploy`.
- [ ] Migrations applied with the **owner/superuser** role; runtime app connects as `app_user`.
- [ ] Reference data seeded (`NODE_ENV=production npm run db:seed`, idempotent).

## Application

- [ ] `server/.env` populated from `server/.env.example` (valid `DATABASE_URL`, JWT secrets, etc.).
- [ ] Prisma client regenerated against the deployed schema.
- [ ] All modules mounted in `server.js` (auth, buildings, assets, assessments, reserve-funds).
- [ ] Health check responds (`GET /api/health`).

## Security & multi-tenancy

- [ ] RLS policies present and active (`0002_rls_policies` applied; runtime role is non-owner).
- [ ] Tenant isolation verified for new modules (company-scoped + building-scoped queries).
- [ ] Auth flow verified (access + refresh tokens, role gates).

## Sign-off

- [ ] No ⏳ blockers remain in this document.

-- ASC 3D Takeoff — Row-Level Security + soft-delete partial indexes (0002_rls_policies)
--
-- This is the database-layer half of tenant isolation (defense in depth). The
-- application layer (request-scoped Prisma client, added in the Auth & Multi-Tenancy
-- phase) is the primary enforcement; these policies are the backstop so that even a
-- raw or buggy query cannot cross tenant boundaries.
--
-- HOW IT WORKS
--   The application must connect as a NON-superuser, NON-owner role (see
--   docs/DATABASE_BOOTSTRAP.md -> "app_user"). For each request/transaction the app
--   sets the tenant context:
--       SET app.current_company = '<company-uuid>';
--       SET app.is_super_admin  = 'off';   -- or 'on' for SUPER_ADMIN sessions
--   Superusers and the table owner BYPASS RLS (used by migrations and seeding), so
--   isolation only takes effect for the dedicated app role. This wiring is added in
--   the next phase; the policies below are installed now so the data layer is ready.

-- ---------------------------------------------------------------------------
-- Helper functions: read the per-session tenant context safely.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app_current_company() RETURNS uuid
  LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('app.current_company', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_is_super_admin() RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT COALESCE(current_setting('app.is_super_admin', true), 'off') = 'on'
$$;

-- ---------------------------------------------------------------------------
-- Tenant root: companies (the tenant key is the row's own id).
-- ---------------------------------------------------------------------------

ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "companies"
  USING (app_is_super_admin() OR "id" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "id" = app_current_company());

-- ---------------------------------------------------------------------------
-- Users: companyId is nullable (SUPER_ADMIN rows have NULL company and are only
-- visible to super-admin sessions).
-- ---------------------------------------------------------------------------

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "users"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Asset categories: NULL companyId == global lookup (readable by every tenant);
-- writes to global rows require super-admin.
-- ---------------------------------------------------------------------------

ALTER TABLE "asset_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "asset_categories"
  USING (app_is_super_admin() OR "companyId" IS NULL OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Standard tenant-scoped tables (companyId NOT NULL): identical policy shape.
-- ---------------------------------------------------------------------------

ALTER TABLE "company_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "company_settings"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "projects" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "projects"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "buildings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "buildings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "buildings"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "building_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "building_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "building_photos"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "floors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "floors" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "floors"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "documents"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "assets"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "asset_lifecycle_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_lifecycle_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "asset_lifecycle_events"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "assessments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assessments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "assessments"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "measurements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "measurements" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "measurements"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "assessment_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assessment_reports" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "assessment_reports"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "reserve_fund_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reserve_fund_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "reserve_fund_plans"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "reserve_fund_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reserve_fund_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "reserve_fund_items"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

-- NOTE: "refresh_tokens" has no companyId and is intentionally excluded from tenant
-- RLS. It is owned per-user and is only ever queried by the auth service (by tokenHash
-- / userId), which runs before a tenant context exists.

-- ---------------------------------------------------------------------------
-- Soft-delete partial indexes: keep "active row" lookups fast as tables grow.
-- (Prisma cannot express partial indexes, so they live here.)
-- ---------------------------------------------------------------------------

CREATE INDEX "companies_active_idx"          ON "companies"          ("id")                       WHERE "deletedAt" IS NULL;
CREATE INDEX "users_active_idx"              ON "users"              ("companyId")                WHERE "deletedAt" IS NULL;
CREATE INDEX "projects_active_idx"           ON "projects"           ("companyId")                WHERE "deletedAt" IS NULL;
CREATE INDEX "buildings_active_idx"          ON "buildings"          ("companyId")                WHERE "deletedAt" IS NULL;
CREATE INDEX "floors_active_idx"             ON "floors"             ("companyId", "buildingId")  WHERE "deletedAt" IS NULL;
CREATE INDEX "documents_active_idx"          ON "documents"          ("companyId", "buildingId")  WHERE "deletedAt" IS NULL;
CREATE INDEX "assets_active_idx"             ON "assets"             ("companyId", "buildingId")  WHERE "deletedAt" IS NULL;
CREATE INDEX "assessments_active_idx"        ON "assessments"        ("companyId", "buildingId")  WHERE "deletedAt" IS NULL;
CREATE INDEX "measurements_active_idx"       ON "measurements"       ("companyId", "buildingId")  WHERE "deletedAt" IS NULL;
CREATE INDEX "assessment_reports_active_idx" ON "assessment_reports" ("companyId", "buildingId")  WHERE "deletedAt" IS NULL;
CREATE INDEX "reserve_fund_plans_active_idx" ON "reserve_fund_plans" ("companyId", "buildingId")  WHERE "deletedAt" IS NULL;

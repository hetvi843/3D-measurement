-- ASC 3D Takeoff — Asset Foundation (Sprint 2, Task 12).
--
-- Assets become PROJECT-based (a project may own zero or many; a building no longer owns an
-- asset). Introduces normalized, tenant-configurable lookups for Asset Type, Asset Condition
-- and Manufacturer (Asset Category already existed) — no hardcoded enums. Manufacturer is
-- REQUIRED at the application layer; the column is nullable here so pre-existing asset rows
-- (which had no manufacturer FK) migrate in cleanly. buildingId / categoryId become optional
-- and their FKs switch to ON DELETE SET NULL so deleting a building/category only detaches the
-- asset instead of cascading it away.
--
-- Migrations run as the DB owner (bypass RLS). RLS policies for the new lookup tables mirror
-- asset_categories (a NULL companyId row is a GLOBAL lookup readable by every tenant; writes
-- to a tenant row require that tenant's context). App-role privileges on the new tables are
-- granted automatically via the ALTER DEFAULT PRIVILEGES set up in DATABASE_BOOTSTRAP.

-- --- 1. Lookup tables -------------------------------------------------------
CREATE TABLE "asset_types" (
    "id" UUID NOT NULL,
    "companyId" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_types_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "asset_types_companyId_idx" ON "asset_types"("companyId");
CREATE UNIQUE INDEX "asset_types_companyId_code_key" ON "asset_types"("companyId", "code");

CREATE TABLE "asset_conditions" (
    "id" UUID NOT NULL,
    "companyId" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "rank" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_conditions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "asset_conditions_companyId_idx" ON "asset_conditions"("companyId");
CREATE UNIQUE INDEX "asset_conditions_companyId_code_key" ON "asset_conditions"("companyId", "code");

CREATE TABLE "manufacturers" (
    "id" UUID NOT NULL,
    "companyId" UUID,
    "name" TEXT NOT NULL,
    "website" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "manufacturers_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "manufacturers_companyId_idx" ON "manufacturers"("companyId");
CREATE UNIQUE INDEX "manufacturers_companyId_name_key" ON "manufacturers"("companyId", "name");

ALTER TABLE "asset_types" ADD CONSTRAINT "asset_types_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "asset_conditions" ADD CONSTRAINT "asset_conditions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "manufacturers" ADD CONSTRAINT "manufacturers_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- --- 2. Asset columns + FK changes -----------------------------------------
ALTER TABLE "assets" ADD COLUMN "projectId" UUID;
ALTER TABLE "assets" ADD COLUMN "manufacturerId" UUID;
ALTER TABLE "assets" ADD COLUMN "assetTypeId" UUID;
ALTER TABLE "assets" ADD COLUMN "assetConditionId" UUID;
ALTER TABLE "assets" ADD COLUMN "warrantyExpiry" TIMESTAMP(3);

-- buildingId / categoryId become optional; detach (not cascade/restrict) on parent delete.
ALTER TABLE "assets" ALTER COLUMN "buildingId" DROP NOT NULL;
ALTER TABLE "assets" ALTER COLUMN "categoryId" DROP NOT NULL;
ALTER TABLE "assets" DROP CONSTRAINT "assets_buildingId_fkey";
ALTER TABLE "assets" DROP CONSTRAINT "assets_categoryId_fkey";
ALTER TABLE "assets" ADD CONSTRAINT "assets_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "buildings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "asset_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "assets" ADD CONSTRAINT "assets_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_manufacturerId_fkey" FOREIGN KEY ("manufacturerId") REFERENCES "manufacturers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_assetTypeId_fkey" FOREIGN KEY ("assetTypeId") REFERENCES "asset_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_assetConditionId_fkey" FOREIGN KEY ("assetConditionId") REFERENCES "asset_conditions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "assets_companyId_projectId_idx" ON "assets"("companyId", "projectId");
CREATE INDEX "assets_manufacturerId_idx" ON "assets"("manufacturerId");

-- --- 3. Row-Level Security for the new lookup tables (mirror asset_categories) ---
ALTER TABLE "asset_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "asset_types"
  USING (app_is_super_admin() OR "companyId" IS NULL OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "asset_conditions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_conditions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "asset_conditions"
  USING (app_is_super_admin() OR "companyId" IS NULL OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "manufacturers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "manufacturers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "manufacturers"
  USING (app_is_super_admin() OR "companyId" IS NULL OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

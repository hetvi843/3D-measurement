-- ASC 3D Takeoff — Building Element Types (unified measurement classification).
--
-- Introduces ONE configurable, tenant-scoped vocabulary of building components (Room, Balcony,
-- Hallway, Roof, Exterior Wall, Column, …) that is the single source of truth consumed by BOTH
-- the 3D Takeoff measurement classification AND Assets — replacing the old hardcoded client-side
-- category/objectType constants. Same lookup pattern as the asset lookups: a NULL companyId row
-- is a GLOBAL default readable by every tenant; a company may add/override its own rows.
--
-- Migrations run as the DB owner (bypass RLS). RLS policy mirrors asset_categories/types.

-- --- 1. Table --------------------------------------------------------------
CREATE TABLE "building_element_types" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#64748b',
    "parentClassification" TEXT,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "building_element_types_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "building_element_types_companyId_idx" ON "building_element_types"("companyId");
CREATE UNIQUE INDEX "building_element_types_companyId_code_key" ON "building_element_types"("companyId", "code");

ALTER TABLE "building_element_types"
  ADD CONSTRAINT "building_element_types_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- --- 2. Row-Level Security (mirror asset lookups) --------------------------
ALTER TABLE "building_element_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "building_element_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "building_element_types"
  USING (app_is_super_admin() OR "companyId" IS NULL OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

-- --- 3. Seed the GLOBAL default vocabulary (companyId NULL) -----------------
-- Grouped by parentClassification (Space / Structure / Envelope / Fixture) with a default
-- colour per element (drives canvas/sidebar/export). Tenants inherit these and may add more.
INSERT INTO "building_element_types" ("companyId","name","code","color","parentClassification","updatedAt") VALUES
  (NULL,'Room','room','#3b82f6','Space',CURRENT_TIMESTAMP),
  (NULL,'Apartment','apartment','#6366f1','Space',CURRENT_TIMESTAMP),
  (NULL,'Balcony','balcony','#0ea5e9','Space',CURRENT_TIMESTAMP),
  (NULL,'Hallway','hallway','#f97316','Space',CURRENT_TIMESTAMP),
  (NULL,'Common Area','common-area','#14b8a6','Space',CURRENT_TIMESTAMP),
  (NULL,'Lift Lobby','lift-lobby','#8b5cf6','Space',CURRENT_TIMESTAMP),
  (NULL,'Staircase','staircase','#eab308','Space',CURRENT_TIMESTAMP),
  (NULL,'Parking','parking','#64748b','Space',CURRENT_TIMESTAMP),
  (NULL,'Garden','garden','#22c55e','Space',CURRENT_TIMESTAMP),
  (NULL,'Roof','roof','#a855f7','Structure',CURRENT_TIMESTAMP),
  (NULL,'Ceiling','ceiling','#8b5cf6','Structure',CURRENT_TIMESTAMP),
  (NULL,'Floor','floor','#22c55e','Structure',CURRENT_TIMESTAMP),
  (NULL,'Beam','beam','#64748b','Structure',CURRENT_TIMESTAMP),
  (NULL,'Column','column','#ef4444','Structure',CURRENT_TIMESTAMP),
  (NULL,'Exterior Wall','exterior-wall','#0ea5e9','Envelope',CURRENT_TIMESTAMP),
  (NULL,'Interior Wall','interior-wall','#14b8a6','Envelope',CURRENT_TIMESTAMP),
  (NULL,'Door','door','#f59e0b','Envelope',CURRENT_TIMESTAMP),
  (NULL,'Window','window','#06b6d4','Envelope',CURRENT_TIMESTAMP),
  (NULL,'Fence','fence','#84cc16','Envelope',CURRENT_TIMESTAMP),
  (NULL,'Cabinet','cabinet','#ec4899','Fixture',CURRENT_TIMESTAMP);

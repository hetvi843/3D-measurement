-- ASC 3D Takeoff — Building ontology hierarchy: Category → Element Type → Subtype.
--
-- Completes the single shared classification consumed by every module. Adds building_categories
-- (top level) and building_element_subtypes (leaf level), extends building_element_types with
-- category FK + icon/displayOrder/active, and links Assets to the ontology + their source
-- drawing/measurement (Blueprint → Measurement → Asset). Same nullable-companyId global/own
-- lookup pattern + RLS as the asset lookups. Backfills categories from the legacy
-- parentClassification so existing global element types keep their grouping. Idempotent seeds.

-- ============================ 1. building_categories =========================
CREATE TABLE "building_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#64748b',
    "icon" TEXT,
    "description" TEXT,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "building_categories_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "building_categories_companyId_idx" ON "building_categories"("companyId");
CREATE UNIQUE INDEX "building_categories_companyId_code_key" ON "building_categories"("companyId", "code");
ALTER TABLE "building_categories" ADD CONSTRAINT "building_categories_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "building_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "building_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "building_categories"
  USING (app_is_super_admin() OR "companyId" IS NULL OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

-- =================== 2. building_element_types: new columns ==================
ALTER TABLE "building_element_types" ADD COLUMN "buildingCategoryId" UUID;
ALTER TABLE "building_element_types" ADD COLUMN "icon" TEXT;
ALTER TABLE "building_element_types" ADD COLUMN "displayOrder" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "building_element_types" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "building_element_types" ADD CONSTRAINT "building_element_types_buildingCategoryId_fkey"
  FOREIGN KEY ("buildingCategoryId") REFERENCES "building_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "building_element_types_buildingCategoryId_idx" ON "building_element_types"("buildingCategoryId");

-- ======================= 3. building_element_subtypes ========================
CREATE TABLE "building_element_subtypes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID,
    "buildingElementTypeId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "building_element_subtypes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "building_element_subtypes_companyId_idx" ON "building_element_subtypes"("companyId");
CREATE INDEX "building_element_subtypes_buildingElementTypeId_idx" ON "building_element_subtypes"("buildingElementTypeId");
CREATE UNIQUE INDEX "building_element_subtypes_companyId_buildingElementTypeId_code_key"
  ON "building_element_subtypes"("companyId", "buildingElementTypeId", "code");
ALTER TABLE "building_element_subtypes" ADD CONSTRAINT "building_element_subtypes_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "building_element_subtypes" ADD CONSTRAINT "building_element_subtypes_buildingElementTypeId_fkey"
  FOREIGN KEY ("buildingElementTypeId") REFERENCES "building_element_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "building_element_subtypes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "building_element_subtypes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "building_element_subtypes"
  USING (app_is_super_admin() OR "companyId" IS NULL OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

-- =================== 4. assets: ontology + provenance links ==================
ALTER TABLE "assets" ADD COLUMN "buildingElementTypeId" UUID;
ALTER TABLE "assets" ADD COLUMN "buildingElementSubtypeId" UUID;
ALTER TABLE "assets" ADD COLUMN "drawingId" UUID;
ALTER TABLE "assets" ADD COLUMN "sourceMeasurementClientId" TEXT;
ALTER TABLE "assets" ADD CONSTRAINT "assets_buildingElementTypeId_fkey"
  FOREIGN KEY ("buildingElementTypeId") REFERENCES "building_element_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_buildingElementSubtypeId_fkey"
  FOREIGN KEY ("buildingElementSubtypeId") REFERENCES "building_element_subtypes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_drawingId_fkey"
  FOREIGN KEY ("drawingId") REFERENCES "takeoff_drawings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "assets_buildingElementTypeId_idx" ON "assets"("buildingElementTypeId");
CREATE INDEX "assets_buildingElementSubtypeId_idx" ON "assets"("buildingElementSubtypeId");
CREATE INDEX "assets_drawingId_idx" ON "assets"("drawingId");

-- ============================ 5. Seed categories =============================
INSERT INTO "building_categories" ("companyId","name","code","color","displayOrder","updatedAt") VALUES
  (NULL,'Space','space','#3b82f6',1,CURRENT_TIMESTAMP),
  (NULL,'Structure','structure','#64748b',2,CURRENT_TIMESTAMP),
  (NULL,'Envelope','envelope','#0ea5e9',3,CURRENT_TIMESTAMP),
  (NULL,'Fixture','fixture','#ec4899',4,CURRENT_TIMESTAMP),
  (NULL,'Services','services','#f43f5e',5,CURRENT_TIMESTAMP);

-- =========== 6. Backfill element types' category from legacy grouping ========
UPDATE "building_element_types" bet
   SET "buildingCategoryId" = (
     SELECT bc.id FROM "building_categories" bc
      WHERE bc."companyId" IS NULL AND lower(bc.name) = lower(bet."parentClassification")
   )
 WHERE bet."parentClassification" IS NOT NULL AND bet."buildingCategoryId" IS NULL;

-- =============== 7. Seed additional global element types ====================
INSERT INTO "building_element_types" ("companyId","name","code","color","parentClassification","buildingCategoryId","displayOrder","updatedAt")
SELECT NULL, v.name, v.code, v.color, v.pc,
       (SELECT id FROM "building_categories" WHERE "companyId" IS NULL AND lower(name)=lower(v.pc)),
       v.ord, CURRENT_TIMESTAMP
  FROM (VALUES
    ('Wall','wall','#0ea5e9','Envelope',30),
    ('Storage','storage','#a3a3a3','Space',31),
    ('Plant Room','plant-room','#f43f5e','Services',32),
    ('Lift','lift','#8b5cf6','Services',33)
  ) AS v(name,code,color,pc,ord)
 WHERE NOT EXISTS (
   SELECT 1 FROM "building_element_types" WHERE "companyId" IS NULL AND code = v.code
 );

-- ================= 8. Seed global subtypes (per parent type) =================
INSERT INTO "building_element_subtypes" ("companyId","buildingElementTypeId","name","code","displayOrder","updatedAt")
SELECT NULL, t.id, s.name, s.code, s.ord, CURRENT_TIMESTAMP
  FROM (VALUES
    ('room','Bedroom','bedroom',1),('room','Kitchen','kitchen',2),('room','Bathroom','bathroom',3),
    ('room','Living Room','living-room',4),('room','Laundry','laundry',5),('room','Dining','dining',6),
    ('wall','Exterior','exterior',1),('wall','Interior','interior',2),('wall','Fire Rated','fire-rated',3),('wall','Retaining','retaining',4),
    ('roof','Metal','metal',1),('roof','Concrete','concrete',2),('roof','Tile','tile',3),('roof','Flat','flat',4),('roof','Sloped','sloped',5),
    ('door','Single','single',1),('door','Double','double',2),('door','Sliding','sliding',3),('door','Fire','fire',4),
    ('window','Casement','casement',1),('window','Sliding','sliding',2),('window','Fixed','fixed',3),('window','Awning','awning',4)
  ) AS s(type_code,name,code,ord)
  JOIN "building_element_types" t ON t."companyId" IS NULL AND t.code = s.type_code
 WHERE NOT EXISTS (
   SELECT 1 FROM "building_element_subtypes" x
    WHERE x."companyId" IS NULL AND x."buildingElementTypeId" = t.id AND x.code = s.code
 );

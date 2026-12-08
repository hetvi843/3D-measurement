-- ASC 3D Takeoff — per-company overrides for GLOBAL building element types (TASK 3).
--
-- Purely ADDITIVE: one new table, no column dropped, no row rewritten. Existing building element
-- types, the measurements/assets/proposals that reference them, and every existing permission are
-- untouched — a deployment with no overrides behaves exactly as it did before.
--
-- An override stores only a company's difference from a shared, seeded element type: a display
-- name and/or a published flag, keyed by the element type's OWN id. Renaming or unpublishing
-- therefore never changes an id, so historical classifications keep resolving.

CREATE TABLE "building_element_type_overrides" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "buildingElementTypeId" UUID NOT NULL,
    -- NULL means "inherit the global value" — only the fields a company actually changed are set.
    "name" TEXT,
    "active" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "building_element_type_overrides_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "building_element_type_overrides_companyId_idx"
  ON "building_element_type_overrides"("companyId");
CREATE INDEX "building_element_type_overrides_buildingElementTypeId_idx"
  ON "building_element_type_overrides"("buildingElementTypeId");
-- One override per company per element type; the service upserts on this key.
CREATE UNIQUE INDEX "building_element_type_overrides_companyId_typeId_key"
  ON "building_element_type_overrides"("companyId", "buildingElementTypeId");

ALTER TABLE "building_element_type_overrides"
  ADD CONSTRAINT "building_element_type_overrides_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "building_element_type_overrides"
  ADD CONSTRAINT "building_element_type_overrides_typeId_fkey"
  FOREIGN KEY ("buildingElementTypeId") REFERENCES "building_element_types"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant isolation, mirroring every other company-scoped table. Unlike the ontology tables there
-- is NO global (companyId IS NULL) form here: an override is by definition one company's own.
ALTER TABLE "building_element_type_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "building_element_type_overrides" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "building_element_type_overrides"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

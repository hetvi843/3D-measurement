-- ASC 3D Takeoff — 3D Takeoff persistence layer (drawings, pages, floors, rooms,
-- measurements, openings, materials, scene).
--
-- Relational tables with JSONB payload columns. Every table is tenant-scoped (companyId)
-- and therefore gets the same Row-Level Security treatment as the rest of the schema
-- (ENABLE + FORCE RLS + a tenant_isolation policy using the app_current_company() /
-- app_is_super_admin() helpers installed in 0002_rls_policies).

-- CreateTable
CREATE TABLE "takeoff_drawings" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "originalFileName" TEXT,
    "pageCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "takeoff_drawings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "takeoff_pages" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "drawingId" UUID NOT NULL,
    "clientId" TEXT NOT NULL,
    "pageNum" INTEGER NOT NULL,
    "name" TEXT,
    "category" TEXT NOT NULL DEFAULT 'other',
    "width" INTEGER,
    "height" INTEGER,
    "fullImageKey" TEXT,
    "thumbnailKey" TEXT,
    "calibration" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "takeoff_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "takeoff_floors" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "clientId" TEXT,
    "name" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 0,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "takeoff_floors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "takeoff_rooms" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "floorId" UUID,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "floorPageId" TEXT,
    "elevationPageId" TEXT,
    "floorArea" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "wallArea" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "wallHeight" DOUBLE PRECISION,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "takeoff_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "takeoff_measurements" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "clientId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" DOUBLE PRECISION,
    "unit" TEXT,
    "geometry" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "takeoff_measurements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "takeoff_openings" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "takeoff_openings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "takeoff_materials" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "takeoff_materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "takeoff_scenes" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "camera" JSONB,
    "viewState" JSONB,
    "renderSettings" JSONB,
    "globalTileSettings" JSONB,
    "boundaries" JSONB,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "takeoff_scenes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "takeoff_drawings_companyId_idx" ON "takeoff_drawings"("companyId");
CREATE INDEX "takeoff_drawings_companyId_projectId_idx" ON "takeoff_drawings"("companyId", "projectId");
CREATE INDEX "takeoff_pages_companyId_projectId_idx" ON "takeoff_pages"("companyId", "projectId");
CREATE INDEX "takeoff_pages_drawingId_idx" ON "takeoff_pages"("drawingId");
CREATE INDEX "takeoff_floors_companyId_projectId_idx" ON "takeoff_floors"("companyId", "projectId");
CREATE INDEX "takeoff_rooms_companyId_projectId_idx" ON "takeoff_rooms"("companyId", "projectId");
CREATE INDEX "takeoff_measurements_companyId_projectId_idx" ON "takeoff_measurements"("companyId", "projectId");
CREATE INDEX "takeoff_measurements_roomId_idx" ON "takeoff_measurements"("roomId");
CREATE INDEX "takeoff_openings_companyId_projectId_idx" ON "takeoff_openings"("companyId", "projectId");
CREATE INDEX "takeoff_openings_roomId_idx" ON "takeoff_openings"("roomId");
CREATE INDEX "takeoff_materials_companyId_projectId_idx" ON "takeoff_materials"("companyId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "takeoff_scenes_projectId_key" ON "takeoff_scenes"("projectId");

-- AddForeignKey
ALTER TABLE "takeoff_drawings" ADD CONSTRAINT "takeoff_drawings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_pages" ADD CONSTRAINT "takeoff_pages_drawingId_fkey" FOREIGN KEY ("drawingId") REFERENCES "takeoff_drawings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_floors" ADD CONSTRAINT "takeoff_floors_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_rooms" ADD CONSTRAINT "takeoff_rooms_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_rooms" ADD CONSTRAINT "takeoff_rooms_floorId_fkey" FOREIGN KEY ("floorId") REFERENCES "takeoff_floors"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "takeoff_measurements" ADD CONSTRAINT "takeoff_measurements_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "takeoff_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_openings" ADD CONSTRAINT "takeoff_openings_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "takeoff_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_materials" ADD CONSTRAINT "takeoff_materials_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_scenes" ADD CONSTRAINT "takeoff_scenes_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Row-Level Security: tenant isolation for every new takeoff table.
-- Mirrors the policy shape installed in 0002_rls_policies for companyId-scoped tables.
-- ---------------------------------------------------------------------------

ALTER TABLE "takeoff_drawings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "takeoff_drawings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "takeoff_drawings"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "takeoff_pages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "takeoff_pages" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "takeoff_pages"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "takeoff_floors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "takeoff_floors" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "takeoff_floors"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "takeoff_rooms" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "takeoff_rooms" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "takeoff_rooms"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "takeoff_measurements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "takeoff_measurements" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "takeoff_measurements"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "takeoff_openings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "takeoff_openings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "takeoff_openings"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "takeoff_materials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "takeoff_materials" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "takeoff_materials"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "takeoff_scenes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "takeoff_scenes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "takeoff_scenes"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Soft-delete partial indexes (Prisma can't express partial indexes).
-- ---------------------------------------------------------------------------

CREATE INDEX "takeoff_drawings_active_idx" ON "takeoff_drawings" ("companyId", "projectId") WHERE "deletedAt" IS NULL;
CREATE INDEX "takeoff_rooms_active_idx"    ON "takeoff_rooms"    ("companyId", "projectId") WHERE "deletedAt" IS NULL;
CREATE INDEX "takeoff_floors_active_idx"   ON "takeoff_floors"   ("companyId", "projectId") WHERE "deletedAt" IS NULL;

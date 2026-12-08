-- ASC 3D Takeoff — Per-drawing takeoff isolation.
--
-- Before this migration rooms, materials and the scene were scoped to the PROJECT, so every
-- drawing in a project shared one workspace. This migration gives each drawing its own
-- isolated workspace: rooms / materials / scene now carry a `drawingId`.
--
--   • Add nullable "drawingId" to takeoff_rooms, takeoff_materials, takeoff_scenes.
--   • Backfill existing rows onto the project's FIRST (earliest, non-deleted) drawing so no
--     saved work is lost — legacy project-level takeoffs re-appear under that drawing.
--   • takeoff_scenes moves from one-per-project to one-per-drawing (drop the projectId unique,
--     add a unique on drawingId).
--   • FKs cascade: deleting a drawing removes its rooms/materials/scene (its whole workspace).
--
-- Migrations run as the DB owner/superuser, which BYPASSES row-level security, so the
-- backfill UPDATEs below are not filtered by the tenant_isolation policies.

-- --- 1. Columns -------------------------------------------------------------
ALTER TABLE "takeoff_rooms"     ADD COLUMN "drawingId" UUID;
ALTER TABLE "takeoff_materials" ADD COLUMN "drawingId" UUID;
ALTER TABLE "takeoff_scenes"    ADD COLUMN "drawingId" UUID;

-- --- 2. Backfill onto each project's first drawing --------------------------
UPDATE "takeoff_rooms" r
SET "drawingId" = d.id
FROM (
  SELECT DISTINCT ON ("projectId") "id", "projectId"
  FROM "takeoff_drawings"
  WHERE "deletedAt" IS NULL
  ORDER BY "projectId", "createdAt" ASC
) d
WHERE r."projectId" = d."projectId" AND r."drawingId" IS NULL;

UPDATE "takeoff_materials" m
SET "drawingId" = d.id
FROM (
  SELECT DISTINCT ON ("projectId") "id", "projectId"
  FROM "takeoff_drawings"
  WHERE "deletedAt" IS NULL
  ORDER BY "projectId", "createdAt" ASC
) d
WHERE m."projectId" = d."projectId" AND m."drawingId" IS NULL;

UPDATE "takeoff_scenes" s
SET "drawingId" = d.id
FROM (
  SELECT DISTINCT ON ("projectId") "id", "projectId"
  FROM "takeoff_drawings"
  WHERE "deletedAt" IS NULL
  ORDER BY "projectId", "createdAt" ASC
) d
WHERE s."projectId" = d."projectId" AND s."drawingId" IS NULL;

-- --- 3. takeoff_scenes: one-per-project -> one-per-drawing ------------------
DROP INDEX IF EXISTS "takeoff_scenes_projectId_key";
CREATE INDEX "takeoff_scenes_projectId_idx" ON "takeoff_scenes"("projectId");
CREATE UNIQUE INDEX "takeoff_scenes_drawingId_key" ON "takeoff_scenes"("drawingId");

-- --- 4. Indexes for the new FKs --------------------------------------------
CREATE INDEX "takeoff_rooms_drawingId_idx"     ON "takeoff_rooms"("drawingId");
CREATE INDEX "takeoff_materials_drawingId_idx" ON "takeoff_materials"("drawingId");

-- --- 5. Foreign keys (cascade delete a drawing's whole workspace) -----------
ALTER TABLE "takeoff_rooms"     ADD CONSTRAINT "takeoff_rooms_drawingId_fkey"     FOREIGN KEY ("drawingId") REFERENCES "takeoff_drawings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_materials" ADD CONSTRAINT "takeoff_materials_drawingId_fkey" FOREIGN KEY ("drawingId") REFERENCES "takeoff_drawings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "takeoff_scenes"    ADD CONSTRAINT "takeoff_scenes_drawingId_fkey"    FOREIGN KEY ("drawingId") REFERENCES "takeoff_drawings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

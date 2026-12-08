-- ASC 3D Takeoff — Building-scoped projects (Company → Project → Building → Drawing → …).
--
-- Introduces the Building layer between Project and Drawing. Existing projects automatically
-- receive a default "Main Building" and ALL their existing drawings + assets are migrated onto
-- it (assessments / reserve funds / measurements already reference a building). Going forward
-- new projects get a Main Building on creation (ProjectService) and new drawings resolve a
-- building server-side. Nothing is orphaned; nothing is lost.
--
-- Runs as the DB owner (bypasses RLS). Idempotent: re-running matches nothing new.

-- --- 1. buildingId on drawings ---------------------------------------------
ALTER TABLE "takeoff_drawings" ADD COLUMN "buildingId" UUID;
ALTER TABLE "takeoff_drawings" ADD CONSTRAINT "takeoff_drawings_buildingId_fkey"
  FOREIGN KEY ("buildingId") REFERENCES "buildings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "takeoff_drawings_buildingId_idx" ON "takeoff_drawings"("buildingId");

-- --- 2. A default "Main Building" for every project that has none -----------
-- code is left NULL (the @@unique([companyId, code]) index treats NULLs as distinct, so no
-- collision). One per project, scoped to the project's company.
INSERT INTO "buildings" ("id","companyId","projectId","name","status","createdAt","updatedAt")
SELECT gen_random_uuid(), p."companyId", p.id, 'Main Building', 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  FROM "projects" p
 WHERE p."deletedAt" IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM "buildings" b WHERE b."projectId" = p.id AND b."deletedAt" IS NULL
   );

-- --- 3. Backfill existing drawings onto their project's building -----------
-- Prefer the earliest building of the project (the Main Building just created, or a pre-existing
-- one). Every project now has at least one building, so this always resolves for a project drawing.
UPDATE "takeoff_drawings" d
   SET "buildingId" = (
     SELECT b.id FROM "buildings" b
      WHERE b."projectId" = d."projectId" AND b."deletedAt" IS NULL
      ORDER BY b."createdAt" ASC, b.id ASC LIMIT 1
   )
 WHERE d."buildingId" IS NULL AND d."projectId" IS NOT NULL;

-- --- 4. Backfill existing assets that have a project but no building --------
UPDATE "assets" a
   SET "buildingId" = (
     SELECT b.id FROM "buildings" b
      WHERE b."projectId" = a."projectId" AND b."deletedAt" IS NULL
      ORDER BY b."createdAt" ASC, b.id ASC LIMIT 1
   )
 WHERE a."buildingId" IS NULL AND a."projectId" IS NOT NULL;

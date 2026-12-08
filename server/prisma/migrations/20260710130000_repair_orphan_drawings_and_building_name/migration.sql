-- ASC 3D Takeoff — data repair: normalize the misspelled building name + remove orphaned,
-- un-openable drawings. Both are DATA corrections (no schema change); applied once via
-- `prisma migrate deploy`. Idempotent: re-running matches nothing.

-- --- Issue 2: normalize "Buyilding" → "Building" -----------------------------
-- The misspelling is a persisted value in ONE place — takeoff_rooms.name (a space name). Every
-- surface that shows it (Activity Timeline, measurement list, exports) DERIVES from that column,
-- so correcting the source record fixes them all at once — no UI string replacement anywhere.
-- Case-insensitive so any casing variant is caught; exact-word match so unrelated names that
-- merely contain the substring are untouched.
UPDATE "takeoff_rooms"
   SET "name" = 'Building', "updatedAt" = CURRENT_TIMESTAMP
 WHERE "name" ILIKE 'buyilding';

-- --- Issue 1: remove orphaned, un-openable drawings --------------------------
-- A drawing created whose page upload never persisted (0 pages) can never render and dead-ends
-- the open flow ("the drawing won't open"). Delete ONLY truly-empty orphans — no pages, no
-- rooms, no materials and no scene — so nothing of value can ever be lost (a drawing with any
-- of those is left untouched). Affected projects return to a clean "upload a drawing" state.
-- The client upload path now rolls back on failure, so new orphans cannot be created.
DELETE FROM "takeoff_drawings" d
 WHERE NOT EXISTS (SELECT 1 FROM "takeoff_pages"     p WHERE p."drawingId" = d.id)
   AND NOT EXISTS (SELECT 1 FROM "takeoff_rooms"     r WHERE r."drawingId" = d.id)
   AND NOT EXISTS (SELECT 1 FROM "takeoff_materials" m WHERE m."drawingId" = d.id)
   AND NOT EXISTS (SELECT 1 FROM "takeoff_scenes"    s WHERE s."drawingId" = d.id);

-- ASC 3D Takeoff — drawing file size (20260630120000_add_drawing_filesize)
--
-- Adds a nullable `fileSize` (original PDF size in bytes) to takeoff_drawings so the
-- Drawing Management UI can display each blueprint's size. Display-only metadata; nullable
-- so existing rows (uploaded before this column existed) remain valid. No RLS change — the
-- table already has its policies from the takeoff persistence migration.

-- AlterTable
ALTER TABLE "takeoff_drawings" ADD COLUMN "fileSize" INTEGER;

-- ASC 3D Takeoff — AI subsystem (Project Knowledge, analysis runs, reviewable proposals).
--
-- Purely ADDITIVE: three new tables, two new enums, no change to any existing column, so it is
-- safe to apply to production with live takeoff data. Nothing is backfilled — a project with no
-- knowledge document simply gets the defaults the first time it is opened.
--
-- Tenant isolation follows the same two-layer model as every other tenant table:
--   1. application layer — companyId injected by the scoped Prisma client
--   2. database layer    — the RLS policies at the bottom of this file (defence in depth)

-- ============================== 1. Enums ====================================
CREATE TYPE "AiRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');
CREATE TYPE "AiProposalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- ================= 1b. Page vector data (the AI's best input) ===============
-- A vector PDF already contains its text (with exact glyph positions) and its line work. We
-- extract both at upload time and keep them on the storage volume beside the page images —
-- only the key lives here, exactly like fullImageKey/thumbnailKey. NULL for a scanned drawing.
ALTER TABLE "takeoff_pages" ADD COLUMN "vectorsKey" TEXT;

-- ====================== 2. Project Knowledge (TASK 5) =======================
-- One document per project — the project's memory. PER-PROJECT, never global.
CREATE TABLE "project_knowledge" (
  "id"          UUID         NOT NULL DEFAULT gen_random_uuid(),
  "companyId"   UUID         NOT NULL,
  "projectId"   UUID         NOT NULL,
  "content"     JSONB        NOT NULL,
  "version"     INTEGER      NOT NULL DEFAULT 1,
  "updatedById" UUID,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "project_knowledge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "project_knowledge_projectId_key" ON "project_knowledge"("projectId");
CREATE INDEX "project_knowledge_companyId_idx" ON "project_knowledge"("companyId");

ALTER TABLE "project_knowledge"
  ADD CONSTRAINT "project_knowledge_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_knowledge"
  ADD CONSTRAINT "project_knowledge_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ========================= 3. AI analysis runs ==============================
CREATE TABLE "ai_analysis_runs" (
  "id"           UUID          NOT NULL DEFAULT gen_random_uuid(),
  "companyId"    UUID          NOT NULL,
  "projectId"    UUID          NOT NULL,
  "drawingId"    UUID,
  "pageClientId" TEXT,
  "pageNumber"   INTEGER       NOT NULL DEFAULT 1,
  "status"       "AiRunStatus" NOT NULL DEFAULT 'RUNNING',
  "provider"     TEXT          NOT NULL,
  "model"        TEXT,
  -- TRUE when the answer came from the MockProvider. Surfaced to the UI so a mocked result is
  -- never mistaken for a real one.
  "mock"         BOOLEAN       NOT NULL DEFAULT false,
  "ocrEngine"    TEXT,
  "legend"       JSONB,
  "boundaries"   JSONB,
  "trace"        JSONB,
  "warnings"     JSONB,
  "error"        TEXT,
  "durationMs"   INTEGER,
  "inputTokens"  INTEGER,
  "outputTokens" INTEGER,
  "createdById"  UUID,
  "createdAt"    TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3)  NOT NULL,
  CONSTRAINT "ai_analysis_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_analysis_runs_companyId_projectId_idx" ON "ai_analysis_runs"("companyId", "projectId");
CREATE INDEX "ai_analysis_runs_drawingId_idx" ON "ai_analysis_runs"("drawingId");

ALTER TABLE "ai_analysis_runs"
  ADD CONSTRAINT "ai_analysis_runs_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_analysis_runs"
  ADD CONSTRAINT "ai_analysis_runs_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_analysis_runs"
  ADD CONSTRAINT "ai_analysis_runs_drawingId_fkey"
  FOREIGN KEY ("drawingId") REFERENCES "takeoff_drawings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===================== 4. AI proposals (TASKS 9, 14, 15) ====================
-- The review queue. Geometry is NORMALIZED (0..1 of the page) so it survives the page being
-- re-rendered at any raster scale. Classification is denormalized onto the row (mirroring how
-- takeoff measurements carry theirs) AND keyed by real FKs into the shared building ontology —
-- one ontology, no duplicate lookup table.
CREATE TABLE "ai_proposals" (
  "id"                       UUID               NOT NULL DEFAULT gen_random_uuid(),
  "companyId"                UUID               NOT NULL,
  "projectId"                UUID               NOT NULL,
  "drawingId"                UUID,
  "runId"                    UUID               NOT NULL,
  "kind"                     TEXT               NOT NULL DEFAULT 'space',
  "label"                    TEXT               NOT NULL,
  "geometry"                 JSONB              NOT NULL,
  "confidence"               DOUBLE PRECISION   NOT NULL DEFAULT 0,
  "band"                     TEXT               NOT NULL DEFAULT 'low',
  "status"                   "AiProposalStatus" NOT NULL DEFAULT 'PENDING',
  "source"                   TEXT,
  "reasoning"                TEXT,
  "matchedBy"                TEXT,
  "buildingCategoryId"       UUID,
  "buildingElementTypeId"    UUID,
  "buildingElementSubtypeId" UUID,
  "buildingElementName"      TEXT,
  "color"                    TEXT,
  -- Set when an approved proposal becomes a measurement. The measurement's STABLE client id is
  -- the right reference (measurements are replaced wholesale on every takeoff save, so their DB
  -- ids churn) — exactly the pattern assets.sourceMeasurementClientId already uses.
  "measurementClientId"      TEXT,
  "reviewedById"             UUID,
  "reviewedAt"               TIMESTAMP(3),
  "data"                     JSONB,
  "createdAt"                TIMESTAMP(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"                TIMESTAMP(3)       NOT NULL,
  CONSTRAINT "ai_proposals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_proposals_companyId_projectId_idx" ON "ai_proposals"("companyId", "projectId");
CREATE INDEX "ai_proposals_runId_idx" ON "ai_proposals"("runId");
CREATE INDEX "ai_proposals_drawingId_idx" ON "ai_proposals"("drawingId");
CREATE INDEX "ai_proposals_status_idx" ON "ai_proposals"("status");

ALTER TABLE "ai_proposals"
  ADD CONSTRAINT "ai_proposals_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_proposals"
  ADD CONSTRAINT "ai_proposals_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_proposals"
  ADD CONSTRAINT "ai_proposals_drawingId_fkey"
  FOREIGN KEY ("drawingId") REFERENCES "takeoff_drawings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_proposals"
  ADD CONSTRAINT "ai_proposals_runId_fkey"
  FOREIGN KEY ("runId") REFERENCES "ai_analysis_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_proposals"
  ADD CONSTRAINT "ai_proposals_buildingCategoryId_fkey"
  FOREIGN KEY ("buildingCategoryId") REFERENCES "building_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ai_proposals"
  ADD CONSTRAINT "ai_proposals_buildingElementTypeId_fkey"
  FOREIGN KEY ("buildingElementTypeId") REFERENCES "building_element_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ai_proposals"
  ADD CONSTRAINT "ai_proposals_buildingElementSubtypeId_fkey"
  FOREIGN KEY ("buildingElementSubtypeId") REFERENCES "building_element_subtypes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===================== 5. Row-Level Security (isolation) ====================
-- Same policy shape as every other tenant table: a scoped session sees only its own company's
-- rows; a super-admin session sees everything. Only takes effect for the dedicated app_user
-- role (the owner/superuser bypasses RLS, which is what migrations and seeding rely on).

ALTER TABLE "project_knowledge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_knowledge" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "project_knowledge"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "ai_analysis_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_analysis_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_analysis_runs"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "ai_proposals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_proposals" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_proposals"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

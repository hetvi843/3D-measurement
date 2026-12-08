-- ASC 3D Takeoff — AI Configuration + the central Knowledge repository (SCOUT foundation).
--
-- Purely ADDITIVE. Four new tables, three new enums, two new nullable columns on an existing
-- table. No existing column changes type, loses a default, or is dropped — so this is safe to
-- apply to production with live takeoff data, and every row that exists today keeps working
-- exactly as it does now.
--
--   1. ai_provider_configs   which AI providers a company has connected (keys ENCRYPTED)
--   2. takeoff_drawings      + sourceFileKey / sourceMime — keep the original PDF so a drawing's
--                            vector line work can be RE-extracted (it never could before)
--   3. knowledge_sources     where knowledge comes from
--   4. knowledge_documents   one item of knowledge
--   5. knowledge_chunks      a retrievable passage (+ a Postgres full-text index)
--
-- Tenant isolation is the same two-layer model as every other tenant table:
--   1. application layer — companyId injected by the scoped Prisma client
--   2. database layer    — the RLS policies at the bottom of this file (defence in depth)

-- ===================== 1. AI provider configuration =========================
-- One row per (company, provider). The API key is stored as an AES-256-GCM envelope produced by
-- lib/secretBox.js; there is no column here that holds a usable secret, and none is ever
-- returned to the browser.
CREATE TABLE "ai_provider_configs" (
  "id"               UUID         NOT NULL DEFAULT gen_random_uuid(),
  "companyId"        UUID         NOT NULL,
  "provider"         TEXT         NOT NULL,
  "label"            TEXT,
  "model"            TEXT,
  "temperature"      DOUBLE PRECISION,
  "maxTokens"        INTEGER,
  "baseUrl"          TEXT,
  "organization"     TEXT,
  "endpoint"         TEXT,
  "deployment"       TEXT,
  "apiVersion"       TEXT,
  "apiKeyCiphertext" TEXT,
  "apiKeyLast4"      TEXT,
  "enabled"          BOOLEAN      NOT NULL DEFAULT true,
  "isDefault"        BOOLEAN      NOT NULL DEFAULT false,
  "status"           TEXT         NOT NULL DEFAULT 'UNKNOWN',
  "statusMessage"    TEXT,
  "latencyMs"        INTEGER,
  "lastTestedAt"     TIMESTAMP(3),
  "createdById"      UUID,
  "updatedById"      UUID,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_provider_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_provider_configs_companyId_provider_key"
  ON "ai_provider_configs"("companyId", "provider");
CREATE INDEX "ai_provider_configs_companyId_idx" ON "ai_provider_configs"("companyId");

ALTER TABLE "ai_provider_configs"
  ADD CONSTRAINT "ai_provider_configs_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============ 2. Keep the source PDF (so vectors can be re-extracted) =======
-- A drawing's line work could only ever be extracted at upload, because the original PDF was
-- thrown away. A parser fix, a new engine, or a drawing uploaded by an older client therefore
-- had no way back — the page reported "no vector line work available" forever. Keeping the
-- source makes re-extraction always possible. NULL for every existing drawing, which is exactly
-- what the "needs its source re-attached" state in the UI is derived from.
ALTER TABLE "takeoff_drawings" ADD COLUMN "sourceFileKey" TEXT;
ALTER TABLE "takeoff_drawings" ADD COLUMN "sourceMime" TEXT;

-- ========================= 3. Knowledge enums ===============================
CREATE TYPE "KnowledgeSourceType" AS ENUM (
  'PDF', 'DOCUMENT', 'MANUFACTURER_MANUAL', 'PRODUCT_SPEC', 'BUILDING_CODE',
  'INSPECTION_REPORT', 'ASSET_LIBRARY', 'PREVIOUS_PROJECT', 'PROJECT_KNOWLEDGE', 'API', 'NOTE'
);
CREATE TYPE "KnowledgeSyncStatus" AS ENUM ('IDLE', 'PENDING', 'SYNCING', 'SYNCED', 'FAILED');
CREATE TYPE "KnowledgeDocumentStatus" AS ENUM ('PENDING', 'INDEXED', 'FAILED');

-- ========================= 4. Knowledge sources =============================
CREATE TABLE "knowledge_sources" (
  "id"            UUID                  NOT NULL DEFAULT gen_random_uuid(),
  "companyId"     UUID                  NOT NULL,
  "projectId"     UUID,
  "name"          TEXT                  NOT NULL,
  "type"          "KnowledgeSourceType" NOT NULL,
  "description"   TEXT,
  "uri"           TEXT,
  "config"        JSONB,
  "enabled"       BOOLEAN               NOT NULL DEFAULT true,
  "syncStatus"    "KnowledgeSyncStatus" NOT NULL DEFAULT 'IDLE',
  "syncStartedAt" TIMESTAMP(3),
  "lastSyncedAt"  TIMESTAMP(3),
  "syncError"     TEXT,
  "documentCount" INTEGER               NOT NULL DEFAULT 0,
  "chunkCount"    INTEGER               NOT NULL DEFAULT 0,
  "createdById"   UUID,
  "createdAt"     TIMESTAMP(3)          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3)          NOT NULL,
  CONSTRAINT "knowledge_sources_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "knowledge_sources_companyId_idx" ON "knowledge_sources"("companyId");
CREATE INDEX "knowledge_sources_companyId_projectId_idx" ON "knowledge_sources"("companyId", "projectId");
CREATE INDEX "knowledge_sources_type_idx" ON "knowledge_sources"("type");

ALTER TABLE "knowledge_sources"
  ADD CONSTRAINT "knowledge_sources_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_sources"
  ADD CONSTRAINT "knowledge_sources_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ======================== 5. Knowledge documents ============================
CREATE TABLE "knowledge_documents" (
  "id"          UUID                      NOT NULL DEFAULT gen_random_uuid(),
  "companyId"   UUID                      NOT NULL,
  "sourceId"    UUID                      NOT NULL,
  "projectId"   UUID,
  "title"       TEXT                      NOT NULL,
  "mime"        TEXT,
  "uri"         TEXT,
  "contentKey"  TEXT,
  "text"        TEXT,
  "checksum"    TEXT                      NOT NULL,
  "metadata"    JSONB,
  "tokens"      INTEGER,
  "status"      "KnowledgeDocumentStatus" NOT NULL DEFAULT 'PENDING',
  "statusError" TEXT,
  "createdById" UUID,
  "createdAt"   TIMESTAMP(3)              NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3)              NOT NULL,
  CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- Re-ingesting an identical document is a no-op, not a duplicate. "Do not duplicate knowledge",
-- enforced by the database rather than by convention.
CREATE UNIQUE INDEX "knowledge_documents_sourceId_checksum_key"
  ON "knowledge_documents"("sourceId", "checksum");
CREATE INDEX "knowledge_documents_companyId_idx" ON "knowledge_documents"("companyId");
CREATE INDEX "knowledge_documents_companyId_projectId_idx"
  ON "knowledge_documents"("companyId", "projectId");

ALTER TABLE "knowledge_documents"
  ADD CONSTRAINT "knowledge_documents_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_documents"
  ADD CONSTRAINT "knowledge_documents_sourceId_fkey"
  FOREIGN KEY ("sourceId") REFERENCES "knowledge_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_documents"
  ADD CONSTRAINT "knowledge_documents_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ========================== 6. Knowledge chunks =============================
CREATE TABLE "knowledge_chunks" (
  "id"             UUID         NOT NULL DEFAULT gen_random_uuid(),
  "companyId"      UUID         NOT NULL,
  "sourceId"       UUID         NOT NULL,
  "documentId"     UUID         NOT NULL,
  "projectId"      UUID,
  "ordinal"        INTEGER      NOT NULL,
  "text"           TEXT         NOT NULL,
  "tokens"         INTEGER,
  "locator"        JSONB,
  "embedding"      JSONB,
  "embeddingModel" TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "knowledge_chunks_companyId_idx" ON "knowledge_chunks"("companyId");
CREATE INDEX "knowledge_chunks_documentId_idx" ON "knowledge_chunks"("documentId");
CREATE INDEX "knowledge_chunks_sourceId_idx" ON "knowledge_chunks"("sourceId");
CREATE INDEX "knowledge_chunks_companyId_projectId_idx" ON "knowledge_chunks"("companyId", "projectId");

ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_sourceId_fkey"
  FOREIGN KEY ("sourceId") REFERENCES "knowledge_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_documentId_fkey"
  FOREIGN KEY ("documentId") REFERENCES "knowledge_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The search index. Postgres full-text is REAL retrieval (stemming + ranking), it needs no
-- extension, and it is what SCOUT ranks with until embeddings are provisioned. The vector column
-- above is already in place, so enabling semantic search later is a backfill — not a migration.
CREATE INDEX "knowledge_chunks_fts_idx"
  ON "knowledge_chunks" USING GIN (to_tsvector('english', "text"));

-- ===================== 7. Row-Level Security (isolation) ====================
-- Same policy shape as every other tenant table: a scoped session sees only its own company's
-- rows; a super-admin session sees everything.

ALTER TABLE "ai_provider_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_provider_configs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_provider_configs"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "knowledge_sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "knowledge_sources" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "knowledge_sources"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "knowledge_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "knowledge_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "knowledge_documents"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

ALTER TABLE "knowledge_chunks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "knowledge_chunks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "knowledge_chunks"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

-- ASC 3D Takeoff — AI Skills (TASK 3).
--
-- Purely ADDITIVE: one new table. No column is dropped, no row is rewritten, and no existing
-- behaviour changes. A deployment with no skills produces byte-identical prompts to the ones it
-- produced before this migration, because an empty skill set renders an empty prompt section.
--
-- A skill is a company-authored MARKDOWN definition of something it measures ("Balcony",
-- "Garage", "Walkway"), injected as context before an analysis. It is not a model, not a
-- fine-tune and not a set of weights — it is text a person wrote and can read back, which is why
-- `content` is TEXT and not a vendor-specific structure. Every provider consumes it identically.

CREATE TABLE "ai_skills" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT,
    "content" TEXT NOT NULL,
    -- A disabled skill stays editable but leaves the prompt entirely, so a user can test whether
    -- a definition helps without losing the work of writing it.
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_skills_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_skills_companyId_idx" ON "ai_skills"("companyId");
-- One definition per name per company: a "Balcony" skill has exactly one home, so there is never
-- a question of which of two definitions the prompt used.
CREATE UNIQUE INDEX "ai_skills_companyId_name_key" ON "ai_skills"("companyId", "name");

ALTER TABLE "ai_skills"
  ADD CONSTRAINT "ai_skills_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant isolation, mirroring every other company-scoped table. A skill encodes how a firm reads
-- its own drawings — commercially sensitive knowledge — so it never leaves its company.
ALTER TABLE "ai_skills" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_skills" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_skills"
  USING (app_is_super_admin() OR "companyId" = app_current_company())
  WITH CHECK (app_is_super_admin() OR "companyId" = app_current_company());

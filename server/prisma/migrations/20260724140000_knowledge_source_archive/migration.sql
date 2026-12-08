-- Archive (soft-delete) for knowledge sources
--
-- The client's rule: "don't ever delete it." Knowledge sources used to be physically removed (with
-- their documents and passages). They now ARCHIVE: `deletedAt` hides a source and its knowledge
-- from every normal view and from retrieval, and clearing it restores everything intact.
--
-- Additive and nullable: every existing source stays live (deletedAt NULL), and every existing
-- query keeps working. No RLS change — inherited from the knowledge_sources table policy.
ALTER TABLE "knowledge_sources" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

-- Knowledge Source type: URL
--
-- Adds a URL source type so regulatory documents and spec pages can be added by web address and
-- fetched/ingested server-side, alongside the existing upload and typed-note sources. Additive
-- only: no existing row, column or value changes.
--
-- `ALTER TYPE ... ADD VALUE` cannot run inside a transaction block, and Prisma runs each migration
-- statement-by-statement outside one for exactly this reason. `IF NOT EXISTS` makes it idempotent.
ALTER TYPE "KnowledgeSourceType" ADD VALUE IF NOT EXISTS 'URL';

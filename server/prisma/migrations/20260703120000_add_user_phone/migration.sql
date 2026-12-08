-- ASC 3D Takeoff — user phone (20260703120000_add_user_phone)
--
-- Adds a nullable `phone` contact number to users for the Settings → User Management
-- module. Nullable so every existing row (created before this column existed) stays valid.
-- No RLS change — the `users` table already has its tenant_isolation policy from
-- 0002_rls_policies, and this column carries no tenant semantics.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "phone" TEXT;

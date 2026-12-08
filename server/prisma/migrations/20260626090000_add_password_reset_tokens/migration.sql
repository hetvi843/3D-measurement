-- ASC 3D Takeoff — password reset tokens (20260626090000_add_password_reset_tokens)
--
-- One row per issued password-reset link. Mirrors "refresh_tokens": it has no
-- companyId and is intentionally LEFT OUT of tenant RLS — it is created/consumed by
-- the auth layer before any tenant context exists and is keyed by tokenHash / userId.
-- Only the SHA-256 hash of the token is stored; the raw token lives solely in the
-- emailed reset URL. Single-use (usedAt) with a short TTL (expiresAt).
--
-- Grants: app_user receives SELECT/INSERT/UPDATE/DELETE automatically via the
-- ALTER DEFAULT PRIVILEGES set up in DATABASE_BOOTSTRAP, so no explicit GRANT here.

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_tokenHash_key" ON "password_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_userId_idx" ON "password_reset_tokens"("userId");

-- CreateIndex
CREATE INDEX "password_reset_tokens_expiresAt_idx" ON "password_reset_tokens"("expiresAt");

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

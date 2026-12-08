// ASC 3D Takeoff — PasswordResetTokenRepository.
//
// Manages the `password_reset_tokens` table (one row per issued reset link). Stores
// only the SHA-256 `tokenHash` — never the raw token, which lives solely in the emailed
// reset URL. Like `refresh_tokens` it has no companyId and is OUTSIDE tenant RLS: it is
// created/consumed before any tenant context exists, via the base Prisma client.

import { prisma } from '../lib/prisma.js';

export class PasswordResetTokenRepository {
  constructor(db = prisma) {
    this.db = db;
  }

  /**
   * Persist a newly issued reset token.
   * @param {{ userId: string, tokenHash: string, expiresAt: Date }} data
   * @returns {Promise<import('@prisma/client').PasswordResetToken>}
   */
  create({ userId, tokenHash, expiresAt }) {
    return this.db.passwordResetToken.create({
      data: { userId, tokenHash, expiresAt },
    });
  }

  /**
   * Find a reset token by its hash (the lookup key on verify/reset).
   * @param {string} tokenHash
   * @returns {Promise<import('@prisma/client').PasswordResetToken|null>}
   */
  findByHash(tokenHash) {
    return this.db.passwordResetToken.findUnique({ where: { tokenHash } });
  }

  /**
   * Invalidate every outstanding (unused) reset token for a user. Called when a new
   * reset is requested so only the latest link is ever live.
   * @param {string} userId
   * @returns {Promise<number>} count invalidated
   */
  async invalidateAllForUser(userId) {
    const { count } = await this.db.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count;
  }

  /**
   * Atomically COMMIT a password reset in one transaction so a crash can never leave the
   * password changed but the token still live (or vice versa):
   *   1. set the user's new password hash,
   *   2. burn the consumed token (usedAt),
   *   3. burn every other outstanding reset token for the user,
   *   4. revoke every live refresh token for the user (force re-login everywhere).
   *
   * All four tables (users, password_reset_tokens, refresh_tokens) use the base Prisma
   * client, so a single $transaction spans them.
   * @param {{ tokenId: string, userId: string, passwordHash: string }} args
   * @returns {Promise<{ refreshTokensRevoked: number }>}
   */
  async commitReset({ tokenId, userId, passwordHash }) {
    const now = new Date();
    const [, , , revoked] = await this.db.$transaction([
      this.db.user.update({
        where: { id: userId },
        data: { passwordHash },
      }),
      this.db.passwordResetToken.update({
        where: { id: tokenId },
        data: { usedAt: now },
      }),
      this.db.passwordResetToken.updateMany({
        where: { userId, usedAt: null, id: { not: tokenId } },
        data: { usedAt: now },
      }),
      this.db.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
    return { refreshTokensRevoked: revoked.count };
  }
}

export const passwordResetTokenRepository = new PasswordResetTokenRepository();
export default passwordResetTokenRepository;

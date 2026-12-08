// ASC 3D Takeoff — RefreshTokenRepository.
//
// Manages the `refresh_tokens` table (one row per issued refresh token). The table is
// append-only in spirit: rotation REVOKES the old row (sets revokedAt + replacedById)
// and inserts a new one rather than mutating in place, giving a full session audit trail
// and enabling reuse detection.
//
// Stores only the SHA-256 `tokenHash` — never the raw token. Excluded from tenant RLS
// (no companyId); queried solely by the auth layer via the base Prisma client.

import { prisma } from '../lib/prisma.js';

export class RefreshTokenRepository {
  constructor(db = prisma) {
    this.db = db;
  }

  /**
   * Persist a newly issued refresh token.
   * @param {{ userId: string, tokenHash: string, expiresAt: Date, userAgent?: string, ip?: string }} data
   * @returns {Promise<import('@prisma/client').RefreshToken>}
   */
  create({ userId, tokenHash, expiresAt, userAgent, ip }) {
    return this.db.refreshToken.create({
      data: { userId, tokenHash, expiresAt, userAgent, ip },
    });
  }

  /**
   * Find a token record by its hash (the lookup key on refresh/logout).
   * @param {string} tokenHash
   * @returns {Promise<import('@prisma/client').RefreshToken|null>}
   */
  findByHash(tokenHash) {
    return this.db.refreshToken.findUnique({ where: { tokenHash } });
  }

  /**
   * Revoke a single token by id (idempotent — already-revoked rows keep their timestamp).
   * @param {string} id
   * @param {string} [replacedById] id of the token that supersedes this one (rotation).
   * @returns {Promise<void>}
   */
  async revoke(id, replacedById) {
    await this.db.refreshToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date(), replacedById: replacedById ?? null },
    });
  }

  /**
   * Atomically rotate: revoke the old token and create its replacement in one
   * transaction so a crash can never leave two live tokens or zero.
   * @param {string} oldId
   * @param {{ userId: string, tokenHash: string, expiresAt: Date, userAgent?: string, ip?: string }} next
   * @returns {Promise<import('@prisma/client').RefreshToken>} the new token record
   */
  async rotate(oldId, next) {
    const [, created] = await this.db.$transaction([
      this.db.refreshToken.updateMany({
        where: { id: oldId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.db.refreshToken.create({ data: next }),
    ]);
    // Link the old row to its successor for the audit trail / reuse detection.
    await this.db.refreshToken.update({
      where: { id: oldId },
      data: { replacedById: created.id },
    });
    return created;
  }

  /**
   * Revoke every live token for a user — used to "log out everywhere" and as the
   * response to detected refresh-token reuse.
   * @param {string} userId
   * @returns {Promise<number>} count revoked
   */
  async revokeAllForUser(userId) {
    const { count } = await this.db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count;
  }
}

export const refreshTokenRepository = new RefreshTokenRepository();
export default refreshTokenRepository;

// ASC 3D Takeoff — TokenService.
//
// Mints and validates the two token types:
//
//   1. Access token  — a signed JWT (HS256). Stateless: carries the claims the API needs
//      (user id, company id, role) so request authorization needs no DB hit. Short TTL.
//
//   2. Refresh token — an OPAQUE, cryptographically-random string. It is NOT a JWT and
//      carries no claims. Only its SHA-256 hash is persisted (refresh_tokens.tokenHash);
//      the raw value lives solely in the client's httpOnly cookie. This makes refresh
//      tokens revocable (delete/revoke the row) and harmless if the DB leaks.

import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { authConfig } from '../auth/auth.config.js';
import { InvalidTokenError, UnauthorizedError } from '../auth/auth.errors.js';

export class TokenService {
  constructor(config = authConfig) {
    this.config = config;
  }

  // -------------------------------------------------------------------------
  // Access tokens (JWT)
  // -------------------------------------------------------------------------

  /**
   * Sign a short-lived access token.
   * @param {{ id: string, companyId: string|null, role: string }} user
   * @returns {{ token: string, expiresIn: string }}
   */
  signAccessToken(user) {
    const { secret, ttl, issuer, audience, algorithm } = this.config.access;
    const payload = {
      // `sub` is the canonical subject claim (the user id).
      sub: user.id,
      companyId: user.companyId ?? null,
      role: user.role,
      type: 'access',
    };
    const token = jwt.sign(payload, secret, {
      algorithm,
      expiresIn: ttl,
      issuer,
      audience,
    });
    return { token, expiresIn: ttl };
  }

  /**
   * Verify an access token and return its claims. Throws a typed auth error so callers
   * can map expiry vs. tampering to distinct client codes.
   * @param {string} token
   * @returns {{ sub: string, companyId: string|null, role: string }}
   */
  verifyAccessToken(token) {
    const { secret, issuer, audience, algorithm } = this.config.access;
    try {
      const claims = jwt.verify(token, secret, {
        algorithms: [algorithm],
        issuer,
        audience,
      });
      if (claims.type !== 'access') {
        throw new UnauthorizedError('Wrong token type', 'WRONG_TOKEN_TYPE');
      }
      return claims;
    } catch (err) {
      if (err instanceof UnauthorizedError) throw err;
      if (err.name === 'TokenExpiredError') {
        throw new UnauthorizedError('Access token expired', 'TOKEN_EXPIRED');
      }
      throw new UnauthorizedError('Invalid access token', 'INVALID_ACCESS_TOKEN');
    }
  }

  // -------------------------------------------------------------------------
  // Refresh tokens (opaque + hashed)
  // -------------------------------------------------------------------------

  /**
   * Generate a fresh opaque refresh token plus the values needed to persist it.
   * The raw `token` is returned to the caller to set in the cookie and is then
   * forgotten server-side — only `tokenHash` is stored.
   * @returns {{ token: string, tokenHash: string, expiresAt: Date }}
   */
  generateRefreshToken() {
    const token = crypto.randomBytes(this.config.refresh.byteLength).toString('base64url');
    const tokenHash = this.hashRefreshToken(token);
    const expiresAt = new Date(
      Date.now() + this.config.refresh.ttlDays * 24 * 60 * 60 * 1000
    );
    return { token, tokenHash, expiresAt };
  }

  /**
   * Deterministic SHA-256 of a raw refresh token, used both to store and to look it up.
   * SHA-256 (not argon2) is correct here: the input already has full 256-bit entropy, so
   * a fast hash is sufficient and keeps the refresh path cheap.
   * @param {string} token
   * @returns {string} hex digest
   */
  hashRefreshToken(token) {
    return this.hashOpaqueToken(token);
  }

  /**
   * Deterministic SHA-256 of any high-entropy opaque token (refresh or password-reset).
   * @param {string} token
   * @returns {string} hex digest
   */
  hashOpaqueToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  // -------------------------------------------------------------------------
  // Password-reset tokens (opaque + hashed, single-use, short TTL)
  // -------------------------------------------------------------------------

  /**
   * Generate a one-time password-reset token. The raw `token` is what goes in the
   * reset URL handed to the user; only `tokenHash` is ever persisted.
   * @returns {{ token: string, tokenHash: string, expiresAt: Date }}
   */
  generatePasswordResetToken() {
    const token = crypto
      .randomBytes(this.config.passwordReset.byteLength)
      .toString('base64url');
    const tokenHash = this.hashOpaqueToken(token);
    const expiresAt = new Date(
      Date.now() + this.config.passwordReset.ttlMinutes * 60 * 1000
    );
    return { token, tokenHash, expiresAt };
  }

  /**
   * Whether a stored reset-token record is currently usable.
   * @param {{ expiresAt: Date, usedAt: Date|null }|null} record
   * @returns {boolean}
   */
  isResetUsable(record) {
    if (!record || record.usedAt) return false;
    return record.expiresAt.getTime() > Date.now();
  }

  /**
   * Throw a typed error if a stored reset-token record is unusable. Used by the
   * reset-password flow, where a bad/expired/used link must be rejected (not just
   * reported). Distinct codes let the UI explain why.
   * @param {{ expiresAt: Date, usedAt: Date|null }|null} record
   */
  assertResetUsable(record) {
    if (!record) {
      throw new InvalidTokenError('Invalid or expired reset link', 'INVALID_RESET_TOKEN');
    }
    if (record.usedAt) {
      throw new InvalidTokenError(
        'This reset link has already been used',
        'RESET_TOKEN_USED'
      );
    }
    if (record.expiresAt.getTime() <= Date.now()) {
      throw new InvalidTokenError('This reset link has expired', 'RESET_TOKEN_EXPIRED');
    }
  }

  /**
   * Throw if a stored refresh-token record is unusable (expired or revoked).
   * @param {{ expiresAt: Date, revokedAt: Date|null }|null} record
   */
  assertRefreshUsable(record) {
    if (!record) throw new InvalidTokenError('Session not found');
    if (record.revokedAt) throw new InvalidTokenError('Session has been revoked');
    if (record.expiresAt.getTime() <= Date.now()) {
      throw new InvalidTokenError('Session has expired');
    }
  }
}

export const tokenService = new TokenService();
export default tokenService;

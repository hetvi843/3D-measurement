// ASC 3D Takeoff — AuthService.
//
// Orchestrates the auth use-cases. Controllers stay thin: they handle HTTP/cookies and
// delegate all logic here. AuthService composes PasswordService, TokenService and the
// repositories; it knows nothing about Express (no req/res), which keeps it testable.
//
// Returned `refreshToken` is the RAW value — the controller's job is to put it in the
// httpOnly cookie and never expose it in the JSON body.

import { passwordService } from './PasswordService.js';
import { tokenService } from './TokenService.js';
import { userRepository } from '../repositories/UserRepository.js';
import { refreshTokenRepository } from '../repositories/RefreshTokenRepository.js';
import {
  InvalidCredentialsError,
  InvalidTokenError,
  ForbiddenError,
} from '../auth/auth.errors.js';

export class AuthService {
  constructor({
    users = userRepository,
    refreshTokens = refreshTokenRepository,
    passwords = passwordService,
    tokens = tokenService,
  } = {}) {
    this.users = users;
    this.refreshTokens = refreshTokens;
    this.passwords = passwords;
    this.tokens = tokens;
  }

  /**
   * Authenticate by email + password and start a session.
   * @param {{ email: string, password: string }} credentials
   * @param {{ userAgent?: string, ip?: string }} [context]
   * @returns {Promise<{ user: object, accessToken: string, expiresIn: string, refreshToken: string }>}
   */
  async login({ email, password }, context = {}) {
    const user = await this.users.findByEmail(email);

    // Anti-enumeration: when the email is unknown, still run a full argon2 verify against
    // a real (lazily computed, cached) placeholder hash so the response time matches the
    // user-exists path — then fail with one generic error.
    const hash = user?.passwordHash ?? (await this._dummyHash());
    const ok = await this.passwords.verify(hash, password);

    if (!user || !ok) {
      throw new InvalidCredentialsError();
    }
    if (!user.isActive) {
      throw new ForbiddenError('This account has been deactivated');
    }

    // Transparent hash upgrade if the policy strengthened since this user last set
    // their password. Best-effort — do not let it break login.
    if (this.passwords.needsRehash(user.passwordHash)) {
      try {
        const rehashed = await this.passwords.hash(password);
        await this.users.updatePasswordHash(user.id, rehashed);
      } catch {
        /* non-fatal */
      }
    }

    await this.users.updateLastLogin(user.id);

    const { accessToken, expiresIn } = this._issueAccess(user);
    const refreshToken = await this._issueRefresh(user.id, context);

    return { user: this.toPublicUser(user), accessToken, expiresIn, refreshToken };
  }

  /**
   * Rotate a refresh token and mint a new access token. Implements reuse detection:
   * presenting an already-revoked token (a stolen/replayed token) nukes the whole
   * session family.
   * @param {string} rawRefreshToken value from the cookie
   * @param {{ userAgent?: string, ip?: string }} [context]
   * @returns {Promise<{ user: object, accessToken: string, expiresIn: string, refreshToken: string }>}
   */
  async refresh(rawRefreshToken, context = {}) {
    if (!rawRefreshToken) throw new InvalidTokenError('No session token provided');

    const tokenHash = this.tokens.hashRefreshToken(rawRefreshToken);
    const record = await this.refreshTokens.findByHash(tokenHash);

    // Reuse detection: a token we know about but that was already revoked means the
    // raw token leaked and is being replayed. Defensively revoke all of the user's
    // sessions and refuse.
    if (record && record.revokedAt) {
      await this.refreshTokens.revokeAllForUser(record.userId);
      throw new InvalidTokenError('Session reuse detected — all sessions revoked');
    }

    this.tokens.assertRefreshUsable(record);

    const user = await this.users.findById(record.userId);
    if (!user || !user.isActive) {
      await this.refreshTokens.revoke(record.id);
      throw new InvalidTokenError('Account is no longer active');
    }

    // Rotate: old row revoked + linked, new row created.
    const next = this.tokens.generateRefreshToken();
    await this.refreshTokens.rotate(record.id, {
      userId: user.id,
      tokenHash: next.tokenHash,
      expiresAt: next.expiresAt,
      userAgent: context.userAgent,
      ip: context.ip,
    });

    const { accessToken, expiresIn } = this._issueAccess(user);
    return {
      user: this.toPublicUser(user),
      accessToken,
      expiresIn,
      refreshToken: next.token,
    };
  }

  /**
   * End a session by revoking the presented refresh token. Idempotent: unknown/absent
   * tokens are treated as already-logged-out (no error), so logout always "succeeds".
   * @param {string} rawRefreshToken
   * @returns {Promise<void>}
   */
  async logout(rawRefreshToken) {
    if (!rawRefreshToken) return;
    const tokenHash = this.tokens.hashRefreshToken(rawRefreshToken);
    const record = await this.refreshTokens.findByHash(tokenHash);
    if (record && !record.revokedAt) {
      await this.refreshTokens.revoke(record.id);
    }
  }

  /**
   * Change the authenticated user's own password. Verifies the current password against the
   * stored hash, sets the new argon2 hash, and revokes EVERY refresh token for the user so
   * all sessions (including this one) are invalidated — the client must sign in again with
   * the new credential. Reuses PasswordService (no duplicated hashing).
   * @param {string} userId
   * @param {string} currentPassword
   * @param {string} newPassword
   * @returns {Promise<void>}
   */
  async changePassword(userId, currentPassword, newPassword) {
    const user = await this.users.findById(userId);
    if (!user || !user.isActive) {
      throw new InvalidTokenError('Account is no longer active');
    }

    const ok = await this.passwords.verify(user.passwordHash, currentPassword);
    if (!ok) {
      // Specific (not anti-enumeration) — the caller is already authenticated as this user.
      throw new InvalidCredentialsError('Your current password is incorrect');
    }

    const passwordHash = await this.passwords.hash(newPassword);
    await this.users.updatePasswordHash(user.id, passwordHash);

    // Log out everywhere: every session must re-authenticate with the new password.
    await this.refreshTokens.revokeAllForUser(user.id);
  }

  /**
   * Resolve the current user from a verified access-token subject (for GET /auth/me).
   * @param {string} userId
   * @returns {Promise<object>} public user
   */
  async getCurrentUser(userId) {
    const user = await this.users.findById(userId);
    if (!user || !user.isActive) {
      throw new InvalidTokenError('Account is no longer active');
    }
    return this.toPublicUser(user);
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * A valid argon2id hash of a throwaway password, computed once and reused, so the
   * "unknown email" branch of login spends the same time as a real verify.
   * @returns {Promise<string>}
   */
  _dummyHash() {
    if (!this._dummyHashPromise) {
      this._dummyHashPromise = this.passwords.hash(
        'unauthenticated-placeholder-password'
      );
    }
    return this._dummyHashPromise;
  }

  _issueAccess(user) {
    // TokenService.signAccessToken returns `{ token, expiresIn }`; the login/refresh
    // flows (and the JSON they send the client) expect `accessToken`. Map it here so the
    // access token is never silently dropped (undefined token → 401 on every protected
    // request, even though login itself appears to succeed).
    const { token, expiresIn } = this.tokens.signAccessToken({
      id: user.id,
      companyId: user.companyId,
      role: user.role,
    });
    return { accessToken: token, expiresIn };
  }

  async _issueRefresh(userId, context) {
    const { token, tokenHash, expiresAt } = this.tokens.generateRefreshToken();
    await this.refreshTokens.create({
      userId,
      tokenHash,
      expiresAt,
      userAgent: context.userAgent,
      ip: context.ip,
    });
    return token;
  }

  /**
   * Strip secrets (passwordHash, soft-delete bookkeeping) before a user crosses the
   * API boundary. Whitelist, not blacklist.
   */
  toPublicUser(user) {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      companyId: user.companyId,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
    };
  }
}

export const authService = new AuthService();
export default authService;

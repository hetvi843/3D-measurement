// ASC 3D Takeoff — PasswordResetService.
//
// Implements the three-step "forgot password" flow, framework-agnostic (no req/res):
//
//   1. requestReset(email)      — anti-enumeration: ALWAYS succeeds silently. If the
//                                 email maps to an active user, mint a single-use token,
//                                 store only its hash, and surface the reset URL (for now
//                                 logged to the console until SMTP is wired in).
//   2. verifyToken(rawToken)    — non-throwing check used by the reset page on load:
//                                 returns { valid: boolean } so the UI can show the form
//                                 or an "expired link" message.
//   3. resetPassword(token, pw) — validate the token, set the new argon2 hash, burn the
//                                 token, and revoke every refresh token for the user
//                                 (sessions everywhere are killed). Throws on a bad token.
//
// Security notes (see docs/AUTHENTICATION_ARCHITECTURE.md):
//   - The raw token has 256 bits of entropy and is never persisted; only its SHA-256
//     hash is stored, so a DB leak yields no usable reset links.
//   - Tokens are single-use and short-lived (config.passwordReset.ttlMinutes).
//   - Requesting a reset invalidates any earlier outstanding link for that user.

import { passwordService } from './PasswordService.js';
import { tokenService } from './TokenService.js';
import { emailService } from './EmailService.js';
import { userRepository } from '../repositories/UserRepository.js';
import { passwordResetTokenRepository } from '../repositories/PasswordResetTokenRepository.js';
import { authConfig } from '../auth/auth.config.js';

export class PasswordResetService {
  constructor({
    users = userRepository,
    resetTokens = passwordResetTokenRepository,
    passwords = passwordService,
    tokens = tokenService,
    email = emailService,
    config = authConfig,
    logger = console,
  } = {}) {
    this.users = users;
    this.resetTokens = resetTokens;
    this.passwords = passwords;
    this.tokens = tokens;
    this.email = email;
    this.config = config;
    this.logger = logger;
  }

  /**
   * Begin a password reset. ALWAYS resolves without revealing whether the email exists
   * (anti-enumeration). When the email belongs to an active user, a fresh single-use
   * token is issued and the reset link is delivered (currently logged server-side).
   * @param {string} email
   * @returns {Promise<void>}
   */
  async requestReset(email) {
    const user = await this.users.findByEmail(email);

    // Unknown email or deactivated account → do nothing, but return identically so the
    // response (and timing, roughly) does not leak account existence.
    if (!user || !user.isActive) {
      return;
    }

    // Only the most recent link should ever be live: burn any earlier outstanding ones.
    await this.resetTokens.invalidateAllForUser(user.id);

    const { token, tokenHash, expiresAt } = this.tokens.generatePasswordResetToken();
    await this.resetTokens.create({ userId: user.id, tokenHash, expiresAt });

    const resetUrl = this.buildResetUrl(token);
    await this._deliverResetLink({ email: user.email, resetUrl, expiresAt });
  }

  /**
   * Non-throwing validity check for the reset page. Confirms the token exists, is unused,
   * and is not expired.
   * @param {string} rawToken
   * @returns {Promise<{ valid: boolean }>}
   */
  async verifyToken(rawToken) {
    if (!rawToken) return { valid: false };
    const tokenHash = this.tokens.hashOpaqueToken(rawToken);
    const record = await this.resetTokens.findByHash(tokenHash);
    return { valid: this.tokens.isResetUsable(record) };
  }

  /**
   * Complete a password reset. Validates the token (throws InvalidTokenError if bad,
   * used, or expired), then atomically sets the new password, burns the token, and
   * revokes all of the user's refresh tokens.
   * @param {string} rawToken
   * @param {string} newPassword
   * @returns {Promise<{ success: true }>}
   */
  async resetPassword(rawToken, newPassword) {
    const tokenHash = this.tokens.hashOpaqueToken(rawToken);
    const record = await this.resetTokens.findByHash(tokenHash);

    // Throws on missing / already-used / expired — these MUST be rejected here.
    this.tokens.assertResetUsable(record);

    const passwordHash = await this.passwords.hash(newPassword);
    await this.resetTokens.commitReset({
      tokenId: record.id,
      userId: record.userId,
      passwordHash,
    });

    return { success: true };
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * Build the absolute reset URL the user clicks, e.g.
   *   http://localhost:5173/reset-password?token=<raw>
   * @param {string} rawToken
   * @returns {string}
   */
  buildResetUrl(rawToken) {
    const { baseUrl, resetPath } = this.config.frontend;
    const path = resetPath.startsWith('/') ? resetPath : `/${resetPath}`;
    return `${baseUrl}${path}?token=${encodeURIComponent(rawToken)}`;
  }

  /**
   * Deliver the reset link by email (EmailService). Best-effort and non-throwing: when SMTP
   * is not configured the mailer logs the link to the console so local testing still works,
   * and any delivery error is logged there too — the reset flow itself never fails on email.
   */
  async _deliverResetLink({ email, resetUrl, expiresAt }) {
    await this.email.sendPasswordReset({ email, resetUrl, expiresAt });
  }
}

export const passwordResetService = new PasswordResetService();
export default passwordResetService;

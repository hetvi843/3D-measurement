// ASC 3D Takeoff — auth HTTP controller.
//
// The ONLY layer that knows about Express req/res and cookies. It delegates all logic to
// AuthService, then shapes the HTTP response: access token + user in the JSON body, the
// refresh token only ever in the httpOnly cookie.

import { authService } from '../services/AuthService.js';
import { passwordResetService } from '../services/PasswordResetService.js';
import { authConfig } from './auth.config.js';

// One generic message for every forgot-password outcome, so a caller can never tell
// whether the email belongs to a real account (anti-enumeration).
const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for that email, a password reset link has been sent.';

// Build the cookie options once from config. maxAge mirrors the refresh-token TTL so the
// browser drops the cookie when the server-side token would have expired anyway.
function refreshCookieOptions() {
  const { cookie, refresh } = authConfig;
  return {
    httpOnly: cookie.httpOnly,
    secure: cookie.secure,
    sameSite: cookie.sameSite,
    path: cookie.path,
    domain: cookie.domain,
    maxAge: refresh.ttlDays * 24 * 60 * 60 * 1000,
  };
}

// Pull request metadata recorded against each refresh token for the session audit trail.
function sessionContext(req) {
  return {
    userAgent: req.headers['user-agent'] || undefined,
    // `trust proxy` should be enabled on the app for req.ip to reflect the real client
    // behind nginx; falls back to the socket address otherwise.
    ip: req.ip || req.socket?.remoteAddress || undefined,
  };
}

export const authController = {
  // POST /auth/login
  async login(req, res) {
    const { user, accessToken, expiresIn, refreshToken } = await authService.login(
      req.body,
      sessionContext(req)
    );
    res.cookie(authConfig.cookie.name, refreshToken, refreshCookieOptions());
    res.status(200).json({ user, accessToken, expiresIn, tokenType: 'Bearer' });
  },

  // POST /auth/refresh — reads the refresh token from the cookie, rotates it.
  async refresh(req, res) {
    const raw = req.cookies?.[authConfig.cookie.name];
    const { user, accessToken, expiresIn, refreshToken } = await authService.refresh(
      raw,
      sessionContext(req)
    );
    res.cookie(authConfig.cookie.name, refreshToken, refreshCookieOptions());
    res.status(200).json({ user, accessToken, expiresIn, tokenType: 'Bearer' });
  },

  // POST /auth/logout — revoke the presented refresh token and clear the cookie.
  async logout(req, res) {
    const raw = req.cookies?.[authConfig.cookie.name];
    await authService.logout(raw);
    // clearCookie must use the SAME path/domain the cookie was set with.
    const { name, path, domain, secure, sameSite, httpOnly } = authConfig.cookie;
    res.clearCookie(name, { path, domain, secure, sameSite, httpOnly });
    res.status(204).end();
  },

  // GET /auth/me — current principal (requires `authenticate`).
  async me(req, res) {
    const user = await authService.getCurrentUser(req.auth.userId);
    res.status(200).json({ user });
  },

  // POST /auth/change-password — authenticated self-service password change. On success every
  // session is revoked (logged out everywhere), so we also clear this request's refresh
  // cookie; the client then redirects to login.
  async changePassword(req, res) {
    await authService.changePassword(
      req.auth.userId,
      req.body.currentPassword,
      req.body.newPassword
    );
    const { name, path, domain, secure, sameSite, httpOnly } = authConfig.cookie;
    res.clearCookie(name, { path, domain, secure, sameSite, httpOnly });
    res.status(200).json({
      message: 'Your password has been changed. Please sign in again with your new password.',
    });
  },

  // POST /auth/forgot-password — request a reset link. Always 200 with a generic
  // message regardless of whether the email exists (anti-enumeration).
  async forgotPassword(req, res) {
    await passwordResetService.requestReset(req.body.email);
    res.status(200).json({ message: FORGOT_PASSWORD_MESSAGE });
  },

  // GET /auth/verify-reset-token?token=... — non-throwing check the reset page uses
  // on load to decide between showing the form and an "expired link" notice.
  async verifyResetToken(req, res) {
    const { valid } = await passwordResetService.verifyToken(req.query.token);
    res.status(200).json({ valid });
  },

  // POST /auth/reset-password — set a new password using a valid one-time token. On
  // success every refresh token for the user is revoked (logged out everywhere).
  async resetPassword(req, res) {
    await passwordResetService.resetPassword(req.body.token, req.body.password);
    res.status(200).json({
      message: 'Your password has been reset. You can now sign in with your new password.',
    });
  },
};

export default authController;

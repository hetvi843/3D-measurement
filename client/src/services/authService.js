// ASC 3D Takeoff — frontend auth service layer.
//
// Thin, framework-agnostic wrapper over the backend /auth endpoints. UI code (the
// AuthProvider) calls these instead of touching axios directly, so the API contract
// lives in one place. Each method returns the public `user` object the backend sends
// ({ id, email, firstName, lastName, role, companyId, isActive, ... }).

import { httpClient, setAccessToken, refreshSession } from './httpClient';

export const authService = {
  // POST /auth/login — exchange credentials for an access token (+ refresh cookie).
  async login(email, password) {
    const { data } = await httpClient.post('/auth/login', { email, password });
    setAccessToken(data.accessToken);
    return data.user;
  },

  // POST /auth/logout — revoke the server session and clear the cookie. We always
  // drop the local access token, even if the network call fails.
  async logout() {
    try {
      await httpClient.post('/auth/logout', {});
    } finally {
      setAccessToken(null);
    }
  },

  // GET /auth/me — current principal for a live access token.
  async me() {
    const { data } = await httpClient.get('/auth/me');
    return data.user;
  },

  // POST /auth/refresh — restore a session on app load using the httpOnly cookie.
  // Throws if there is no valid refresh cookie (i.e. not logged in).
  async restore() {
    const data = await refreshSession();
    return data.user;
  },

  // POST /auth/forgot-password — request a reset link. The backend always answers 200
  // with a generic message (it never reveals whether the email exists).
  async forgotPassword(email) {
    const { data } = await httpClient.post('/auth/forgot-password', { email });
    return data; // { message }
  },

  // GET /auth/verify-reset-token — check whether a reset token is still usable.
  // Returns true/false; used by the reset page on load.
  async verifyResetToken(token) {
    const { data } = await httpClient.get('/auth/verify-reset-token', {
      params: { token },
    });
    return Boolean(data?.valid);
  },

  // POST /auth/reset-password — set a new password with a valid one-time token.
  async resetPassword(token, password) {
    const { data } = await httpClient.post('/auth/reset-password', { token, password });
    return data; // { message }
  },

  // POST /auth/change-password — authenticated self-service change. On success the server
  // revokes every session (logged out everywhere), so the caller should sign out locally
  // and redirect to login afterwards.
  async changePassword(currentPassword, newPassword) {
    const { data } = await httpClient.post('/auth/change-password', {
      currentPassword,
      newPassword,
    });
    return data; // { message }
  },
};

export default authService;

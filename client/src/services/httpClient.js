// ASC 3D Takeoff — authenticated HTTP client.
//
// A single axios instance used for all calls that participate in the auth session.
// Design mirrors the backend token model (see docs/AUTHENTICATION_ARCHITECTURE.md):
//
//   - The short-lived JWT *access token* lives only in memory (this module) and is
//     attached as `Authorization: Bearer <token>` on every request.
//   - The long-lived *refresh token* is an httpOnly cookie (`asc_rt`, path `/auth`)
//     that the browser stores and replays automatically — JS never sees it. We send
//     `withCredentials: true` so it rides along on /auth/refresh and /auth/logout.
//
// On a 401 we transparently try ONE refresh and replay the original request. If the
// refresh fails the session is over: we surface that through the session-expired hook
// so the AuthProvider can drop the user back to the login screen.
//
// The legacy AI endpoints in services/api.js use the bare `axios` global and are left
// untouched — they are public on the backend and must not depend on a session.

import axios from 'axios';

// ---------------------------------------------------------------------------
// In-memory access token (never persisted — persistence is the refresh cookie).
// ---------------------------------------------------------------------------
let accessToken = null;

export function setAccessToken(token) {
  accessToken = token || null;
}

export function getAccessToken() {
  return accessToken;
}

// ---------------------------------------------------------------------------
// Selected tenant (company) for SUPER_ADMIN impersonation. A super admin has no owning
// company, so tenant-scoped writes need an `X-Company-Id` header telling the backend which
// company to act within (see resolveTenant). The selection lives in the tenant store; this
// module just holds the current value so EVERY request attaches the header automatically —
// the rest of the app never sets it manually. For ordinary users it stays null (their
// company comes from their token) and the backend ignores the header anyway.
// ---------------------------------------------------------------------------
let companyId = null;

export function setCompanyId(id) {
  companyId = id || null;
}

export function getCompanyId() {
  return companyId;
}

// Hook invoked when a session can no longer be refreshed. The AuthProvider registers
// a handler that clears the user and shows the "session expired" state.
let sessionExpiredHandler = null;

export function setSessionExpiredHandler(handler) {
  sessionExpiredHandler = handler;
}

export const httpClient = axios.create({
  // All backend APIs live under /api/* (auth + tenant modules), so a single baseURL of
  // '/api' prefixes every call here — e.g. authService.post('/auth/login') hits
  // '/api/auth/login', resources '/buildings' → '/api/buildings'. This keeps the API paths
  // off the SPA's client-side route namespace (no more /buildings collision). In dev Vite
  // proxies /api to the server; in prod nginx routes /api to the server.
  baseURL: '/api',
  withCredentials: true,
});

// ---- Request: attach the bearer access token (+ tenant header) -------------
httpClient.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  // Centralized tenant selection: attached to every authenticated request when a company
  // is selected (SUPER_ADMIN). No call site sets this header itself.
  if (companyId) {
    config.headers['X-Company-Id'] = companyId;
  }
  return config;
});

// ---------------------------------------------------------------------------
// Refresh coordination. A single in-flight refresh is shared by every request
// that 401s at the same time, so a burst of expired calls triggers exactly one
// /auth/refresh round-trip.
// ---------------------------------------------------------------------------
let refreshPromise = null;

// Performs the refresh with the bare axios global (NOT httpClient) so it can never
// recurse back through this response interceptor. Returns the full payload
// ({ user, accessToken, expiresIn, tokenType }) and updates the in-memory token.
export function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = axios
      .post('/api/auth/refresh', {}, { withCredentials: true })
      .then((res) => {
        setAccessToken(res.data.accessToken);
        return res.data;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

function isAuthFlowUrl(url = '') {
  return (
    url.includes('/auth/refresh') ||
    url.includes('/auth/login') ||
    url.includes('/auth/logout') ||
    // Public password-reset endpoints: a 401 here (e.g. an expired reset token) means
    // exactly that — it must surface to the page, not trigger a session refresh/retry.
    url.includes('/auth/forgot-password') ||
    url.includes('/auth/verify-reset-token') ||
    url.includes('/auth/reset-password')
  );
}

// ---- Response: refresh-and-retry once on 401 -------------------------------
httpClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const status = error.response?.status;

    // Only act on a genuine 401, only retry once, and never try to refresh the
    // auth endpoints themselves (a failed refresh/login must surface as-is).
    if (
      status === 401 &&
      original &&
      !original._retry &&
      !isAuthFlowUrl(original.url)
    ) {
      original._retry = true;
      try {
        const data = await refreshSession();
        original.headers = original.headers || {};
        original.headers.Authorization = `Bearer ${data.accessToken}`;
        return httpClient(original);
      } catch (refreshError) {
        setAccessToken(null);
        if (sessionExpiredHandler) sessionExpiredHandler();
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

// ---------------------------------------------------------------------------
// Unload-safe authenticated PUT (fetch keepalive).
//
// The debounced autosave uses the axios instance above during the session. But an in-flight
// axios request is CANCELLED when the page goes away (refresh / tab close / navigation), so the
// final "save on exit" needs a request that survives unload. `navigator.sendBeacon` cannot be
// used here — auth is a `Authorization: Bearer` header and sendBeacon cannot set headers (the
// access token is in memory, not a cookie), so a beacon would hit the API unauthenticated. The
// Fetch `keepalive` flag keeps a real, fully-authenticated request alive past unload.
//
// keepalive bodies are capped (~64KB across all in-flight keepalive requests by the spec), so a
// large payload falls back to a normal fetch — reliable while the page is still alive (the
// visibilitychange/unmount paths fire first), best-effort on a hard kill. Fire-and-forget:
// never awaited, never throws into the caller (the page may be tearing down).
const KEEPALIVE_MAX_BYTES = 60_000;
export function keepalivePut(path, body) {
  const payload = JSON.stringify(body);
  const headers = { 'Content-Type': 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (companyId) headers['X-Company-Id'] = companyId;
  const options = {
    method: 'PUT',
    headers,
    body: payload,
    credentials: 'include',
  };
  // Only tag small payloads keepalive; oversized ones use a normal fetch (no size cap).
  if (payload.length <= KEEPALIVE_MAX_BYTES) options.keepalive = true;
  try {
    return fetch(`/api${path}`, options).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

export default httpClient;

// ASC 3D Takeoff — authentication context/provider.
//
// Single source of truth for "who is logged in" across the SPA. Holds the current
// user and an auth `status` state machine, exposes login/logout, and restores the
// session on first load from the httpOnly refresh cookie.
//
//   status: 'loading'        — restoring an existing session (initial mount)
//           'authenticated'  — user is set, app is usable
//           'unauthenticated'— show the login screen
//
// Token handling lives in services/httpClient.js: the access token is kept in memory
// there; here we only track a lightweight localStorage marker so we know whether to
// attempt a silent restore (avoids a guaranteed-401 refresh call for first-time
// visitors). The secret never touches localStorage.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { authService } from '../services/authService';
import { setSessionExpiredHandler } from '../services/httpClient';
import { flushActiveTakeoff } from '../hooks/useTakeoffSync';

const SESSION_FLAG = 'asc.hasSession';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading');
  // True after a previously-authenticated session could not be refreshed, so the
  // login screen can explain *why* the user is back there.
  const [sessionExpired, setSessionExpired] = useState(false);

  // Register the global "session can't be refreshed" handler used by the axios
  // response interceptor. Runs once.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      localStorage.removeItem(SESSION_FLAG);
      setUser(null);
      setSessionExpired(true);
      setStatus('unauthenticated');
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  // Session restoration on app load.
  useEffect(() => {
    let active = true;

    async function restore() {
      // No prior session marker → don't bother hitting /auth/refresh.
      if (!localStorage.getItem(SESSION_FLAG)) {
        if (active) setStatus('unauthenticated');
        return;
      }
      try {
        const restored = await authService.restore();
        if (!active) return;
        setUser(restored);
        setStatus('authenticated');
      } catch {
        if (!active) return;
        localStorage.removeItem(SESSION_FLAG);
        setStatus('unauthenticated');
      }
    }

    restore();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const loggedIn = await authService.login(email, password);
    localStorage.setItem(SESSION_FLAG, '1');
    setUser(loggedIn);
    setSessionExpired(false);
    setStatus('authenticated');
    return loggedIn;
  }, []);

  const logout = useCallback(async () => {
    // Persist any open takeoff BEFORE the session dies. `authService.logout` drops the access
    // token and revokes the refresh cookie, so anything still pending afterwards can no longer
    // be saved — not even retried. The takeoff owns its own save pipeline; this just waits for
    // it. Best-effort by contract: it never throws, so logout always proceeds.
    await flushActiveTakeoff();
    try {
      await authService.logout();
    } catch {
      /* best-effort: clear locally regardless */
    }
    localStorage.removeItem(SESSION_FLAG);
    setUser(null);
    setSessionExpired(false);
    setStatus('unauthenticated');
  }, []);

  const clearSessionExpired = useCallback(() => setSessionExpired(false), []);

  const value = {
    user,
    status,
    sessionExpired,
    isAuthenticated: status === 'authenticated',
    isLoading: status === 'loading',
    login,
    logout,
    clearSessionExpired,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an <AuthProvider>');
  }
  return ctx;
}

export default AuthContext;

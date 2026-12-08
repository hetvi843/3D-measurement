// ASC 3D Takeoff — central authentication configuration.
//
// Single source of truth for every tunable in the auth layer. Values come from the
// environment so secrets never live in source. Defaults are development-safe but the
// process refuses to boot in production without real secrets (see assertProdSecrets).
//
// Token strategy (see docs/AUTHENTICATION_ARCHITECTURE.md):
//   - Access token : short-lived JWT, returned in the JSON body, sent by the client as
//                    `Authorization: Bearer <token>`. Stateless, never stored server-side.
//   - Refresh token: long-lived OPAQUE random string, delivered ONLY in an httpOnly,
//                    SameSite cookie. Only a SHA-256 hash is stored in the database
//                    (refresh_tokens.tokenHash), so a DB leak does not expose usable tokens.

const isProd = process.env.NODE_ENV === 'production';

// Argon2id parameters. MUST stay in sync with prisma/seed.js so seeded hashes verify
// without a re-hash. OWASP-recommended baseline (19 MiB, 2 iterations, 1 lane).
export const ARGON2_OPTIONS = {
  // `type` is attached in PasswordService where the argon2 module is imported, to keep
  // this config dependency-free and importable from anywhere (incl. docs tooling).
  memoryCost: Number(process.env.ARGON2_MEMORY_COST ?? 19456), // KiB → 19 MiB
  timeCost: Number(process.env.ARGON2_TIME_COST ?? 2),
  parallelism: Number(process.env.ARGON2_PARALLELISM ?? 1),
};

export const authConfig = {
  access: {
    secret: process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-me',
    // Accepts ms-style strings ("15m", "1h") consumed by jsonwebtoken's expiresIn.
    ttl: process.env.JWT_ACCESS_TTL ?? '15m',
    issuer: process.env.JWT_ISSUER ?? 'asc-3d-takeoff',
    audience: process.env.JWT_AUDIENCE ?? 'asc-3d-takeoff-api',
    algorithm: 'HS256',
  },

  refresh: {
    // Lifetime of a refresh token (and therefore of a remembered session) in days.
    ttlDays: Number(process.env.REFRESH_TTL_DAYS ?? 30),
    // Bytes of entropy for the opaque token (256 bits).
    byteLength: Number(process.env.REFRESH_TOKEN_BYTES ?? 32),
  },

  passwordReset: {
    // How long a reset link stays valid. Short on purpose — a reset link is a
    // bearer credential to the account. 30 minutes is the OWASP-style default.
    ttlMinutes: Number(process.env.PASSWORD_RESET_TTL_MINUTES ?? 30),
    // Bytes of entropy for the opaque reset token (256 bits).
    byteLength: Number(process.env.PASSWORD_RESET_TOKEN_BYTES ?? 32),
  },

  // Where the SPA lives, used to build the reset-link URL we hand to the user.
  // Until SMTP is wired in, the link is logged to the server console (see
  // PasswordResetService); this is the base it is built from.
  frontend: {
    baseUrl: (process.env.FRONTEND_URL ?? 'http://localhost:5173').replace(/\/+$/, ''),
    resetPath: process.env.PASSWORD_RESET_PATH ?? '/reset-password',
  },

  cookie: {
    // Name of the cookie carrying the refresh token.
    name: process.env.REFRESH_COOKIE_NAME ?? 'asc_rt',
    // httpOnly: JS in the browser can never read the refresh token (XSS mitigation).
    httpOnly: true,
    // secure: only sent over HTTPS. Forced on in production.
    secure: isProd || process.env.COOKIE_SECURE === 'true',
    // SameSite=strict is safe because the SPA is same-site with the API. Switch to
    // 'none' (with secure) only if the API is served from a different site.
    sameSite: process.env.COOKIE_SAMESITE ?? 'strict',
    // Scope the cookie to the auth endpoints so it is not attached to every API call.
    // Must match where the auth router is mounted (now /api/auth — see server.js).
    path: process.env.COOKIE_PATH ?? '/api/auth',
    // Undefined → host-only cookie (recommended). Set for a shared parent domain.
    domain: process.env.COOKIE_DOMAIN || undefined,
  },

  isProd,
};

// Fail fast: never run production on the baked-in development secret.
export function assertProdSecrets() {
  if (!authConfig.isProd) return;
  if (
    !process.env.JWT_ACCESS_SECRET ||
    process.env.JWT_ACCESS_SECRET === 'dev-access-secret-change-me'
  ) {
    throw new Error(
      '[auth] JWT_ACCESS_SECRET must be set to a strong, unique value in production.'
    );
  }
}

export default authConfig;

# Authentication Architecture

ASC 3D Takeoff — Authentication Foundation

> Status: **source code + architecture only.** No migrations, Prisma commands, Docker,
> database connections, or deployments are performed as part of this phase. The Prisma
> models this layer depends on (`User`, `RefreshToken`) already exist in
> `server/prisma/schema.prisma`.

This document supersedes the high-level sketch in `docs/AUTH_FLOW.md`. Where the two
disagree (most notably: **Argon2id, not bcrypt**), this document is authoritative.

---

## 1. Goals & threat model

| Goal | Mechanism |
| --- | --- |
| Strong password storage | **Argon2id** (memory-hard), parameters in one place |
| Stateless, cheap request auth | **JWT access token** (HS256), short TTL, no DB hit |
| Revocable, long-lived sessions | **Opaque refresh token**, stored hashed, rotated on use |
| XSS cannot steal the long-lived token | Refresh token in an **httpOnly** cookie (never readable by JS, never in the JSON body) |
| CSRF resistance | **SameSite** cookie + the refresh token is useless without also minting a new short access token |
| Stolen-token containment | **Rotation + reuse detection** → replaying a revoked token revokes the whole session family |
| Tenant isolation readiness | Access-token `companyId` claim feeds the request-scoped RLS context (data-layer phase) |

Out of scope for this phase (intentionally): registration/signup, password reset, email
verification, MFA, and all frontend screens.

---

## 2. Token strategy

Two token types with deliberately different designs:

### Access token — JWT (stateless)

- Signed with `JWT_ACCESS_SECRET` using **HS256**.
- Short-lived (`JWT_ACCESS_TTL`, default **15m**).
- Claims: `sub` (user id), `companyId`, `role`, `type: "access"`, plus `iss`/`aud`/`exp`.
- Returned in the **JSON body**; the client sends it as `Authorization: Bearer <token>`.
- **Never stored server-side.** Verification is a signature + claims check — no DB round-trip.
- Because it is stateless it cannot be revoked individually; the short TTL bounds the
  damage window, and account deactivation is enforced on refresh and on `/auth/me`.

### Refresh token — opaque + hashed (stateful)

- A cryptographically random 256-bit string (`crypto.randomBytes`), **not** a JWT — it
  carries no claims and means nothing on its own.
- Only its **SHA-256 hash** is persisted (`refresh_tokens.tokenHash`, unique). The raw
  value exists only in the client's cookie. A database leak therefore exposes no usable
  refresh tokens.
- Delivered **only** as an `httpOnly`, `SameSite`, `Secure` (in prod) cookie scoped to
  `/auth`. JavaScript can never read it; it is not attached to general API calls.
- Long-lived (`REFRESH_TTL_DAYS`, default **30 days**) and **rotated on every use**.

> Why SHA-256 for the refresh token but Argon2id for passwords? Passwords are
> low-entropy and human-chosen, so they need a slow, memory-hard hash to resist
> cracking. A refresh token already has full 256-bit entropy, so a fast hash is
> sufficient and keeps the refresh path inexpensive.

---

## 3. Folder structure

```
server/src/
├── auth/
│   ├── auth.config.js        # central config from env (secrets, TTLs, cookie, argon2)
│   ├── auth.errors.js        # typed errors (status + machine code)
│   ├── auth.controller.js    # HTTP/cookie layer; delegates to AuthService
│   └── index.js              # mountAuth(app) wiring + barrel exports
├── middleware/
│   ├── authenticate.js       # Bearer access-token guard → req.auth
│   ├── requireRole.js        # role-based authorization (SUPER_ADMIN overrides)
│   ├── validate.js           # Zod schema → 400 with field details
│   ├── asyncHandler.js       # forwards async errors to the error handler
│   └── errorHandler.js       # typed errors → consistent JSON envelope
├── services/
│   ├── AuthService.js        # orchestration (login/refresh/logout/me)
│   ├── PasswordService.js    # Argon2id hash/verify/needsRehash
│   └── TokenService.js       # JWT access + opaque refresh mint/verify
├── repositories/
│   ├── UserRepository.js         # users table access (base/privileged client)
│   └── RefreshTokenRepository.js # refresh_tokens: create/find/revoke/rotate
├── validators/
│   └── auth.dto.js           # Zod request schemas (login/refresh/logout)
└── routes/
    └── auth.routes.js        # POST /login, /refresh, /logout · GET /me
```

### Layering (dependency direction)

```
routes → controller → AuthService → { PasswordService, TokenService, repositories }
                                          repositories → lib/prisma.js (base client)
middleware (authenticate/requireRole) → TokenService
```

- **Controllers** are the only place that touches Express `req`/`res` and cookies.
- **AuthService** is framework-agnostic (no `req`/`res`) → unit-testable.
- **Repositories** are the only place that touches Prisma for auth.

---

## 4. Components

### PasswordService (`services/PasswordService.js`)
- `hash(plain)` → Argon2id PHC string (salt + params embedded; no separate salt column).
- `verify(hash, plain)` → constant-time; returns `false` (never throws) on mismatch/malformed.
- `needsRehash(hash)` → `true` if stored params are weaker than current policy.
- Parameters come from `ARGON2_OPTIONS` and **must stay in sync with `prisma/seed.js`**
  (19 MiB / t=2 / p=1, the OWASP baseline).

### TokenService (`services/TokenService.js`)
- `signAccessToken(user)` / `verifyAccessToken(token)` — JWT, typed errors for
  expired vs. invalid (`TOKEN_EXPIRED` vs `INVALID_ACCESS_TOKEN`).
- `generateRefreshToken()` → `{ token, tokenHash, expiresAt }`.
- `hashRefreshToken(token)` → SHA-256 hex (used to store and to look up).
- `assertRefreshUsable(record)` → throws on missing/revoked/expired.

### Repositories
- **UserRepository** — `findByEmail`, `findById`, `updateLastLogin`, `updatePasswordHash`.
  Excludes soft-deleted users (`deletedAt: null`). Uses the **base privileged Prisma
  client** because login happens before any tenant context exists.
- **RefreshTokenRepository** — `create`, `findByHash`, `revoke`, `rotate` (transactional
  revoke-old + create-new), `revokeAllForUser` (logout-everywhere / reuse response).

### AuthService (`services/AuthService.js`)
Orchestrates the four use-cases, applies anti-enumeration, hash upgrades, reuse
detection, and the `toPublicUser` whitelist (strips `passwordHash`).

---

## 5. Endpoints

Mounted at `/auth` via `mountAuth(app)` in `server.js`.

| Method & path | Auth | Body | Success | Notes |
| --- | --- | --- | --- | --- |
| `POST /auth/login` | public | `{ email, password }` | `200` `{ user, accessToken, expiresIn, tokenType }` + `Set-Cookie` refresh | Generic `401` on bad credentials |
| `POST /auth/refresh` | cookie | — | `200` `{ user, accessToken, … }` + rotated cookie | Reads refresh token from cookie |
| `POST /auth/logout` | cookie | — | `204` + cleared cookie | Idempotent |
| `GET /auth/me` | Bearer | — | `200` `{ user }` | Requires `authenticate` |

### Response envelopes

Success bodies are endpoint-specific (above). Errors are uniform:

```json
{ "error": { "code": "INVALID_CREDENTIALS", "message": "Invalid email or password" } }
```

Validation errors add `error.details: [{ path, message }]`.

| Code | Status | When |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Body failed Zod validation |
| `INVALID_CREDENTIALS` | 401 | Wrong email/password (generic, anti-enumeration) |
| `MISSING_TOKEN` / `TOKEN_EXPIRED` / `INVALID_ACCESS_TOKEN` | 401 | Access-token problems |
| `INVALID_TOKEN` | 401 | Refresh token missing/expired/revoked/reused |
| `FORBIDDEN` | 403 | Authenticated but wrong role / deactivated account |
| `INTERNAL_ERROR` | 500 | Unexpected (details masked) |

---

## 6. Flows

### Login
1. Validate body (`loginSchema`, email normalized to lowercase).
2. `UserRepository.findByEmail`. Run `PasswordService.verify` **even if the user is
   absent** (against a dummy hash) so response time does not reveal account existence.
3. On success: reject if `!isActive`; transparently re-hash if `needsRehash`; stamp
   `lastLoginAt`.
4. Issue access token (body) + create & set refresh token (cookie).

### Refresh (rotation + reuse detection)
1. Read raw refresh token from the cookie; hash it; `findByHash`.
2. **Reuse detection:** if the row exists *and is already revoked*, the token was
   replayed → `revokeAllForUser` and `401 INVALID_TOKEN`.
3. Else assert usable (not expired/revoked), re-check the user is active.
4. **Rotate** in a transaction: revoke old row (link `replacedById`), insert new row.
5. Issue a fresh access token + set the new refresh cookie.

### Logout
1. Read raw refresh token; if present and live, revoke that row.
2. Clear the cookie (same path/domain/flags it was set with). Always `204` (idempotent).

### Authenticated request
`authenticate` extracts the Bearer token → `verifyAccessToken` → attaches
`req.auth = { userId, companyId, role, isSuperAdmin }`. `requireRole(...roles)` then
gates by role (SUPER_ADMIN always passes).

---

## 7. Roles & authorization

Roles mirror the Prisma `Role` enum, most → least privileged:

`SUPER_ADMIN` → `COMPANY_ADMIN` → `INSPECTOR` → `VIEWER`

- `SUPER_ADMIN` is cross-tenant (`companyId = null`) and overrides every `requireRole` gate.
- `requireRole` must run **after** `authenticate`; it fails closed if `req.auth` is absent.

```js
import { authenticate } from './src/middleware/authenticate.js';
import { requireRole } from './src/middleware/requireRole.js';

router.post('/buildings',
  authenticate,
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  handler,
);
```

---

## 8. Multi-tenancy hand-off

This layer produces the inputs the data layer needs for tenant isolation but does **not**
itself bind the tenant context:

- The access token carries `companyId` and `role`; `authenticate` exposes them on
  `req.auth`.
- In the data-layer phase, a request-scoped Prisma client will run
  `SET app.current_company = '<companyId>'` and `SET app.is_super_admin = 'on'|'off'`,
  which drives the Row-Level Security policies already installed in
  `server/prisma/migrations/0002_rls_policies`.
- Auth deliberately uses the **base (privileged) Prisma client**: login/refresh run
  *before* a tenant context exists and must look users up across tenants.
  `refresh_tokens` is intentionally excluded from RLS (no `companyId`).

---

## 9. Configuration

All tunables live in `server/src/auth/auth.config.js`, sourced from env (see
`server/.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `JWT_ACCESS_SECRET` | dev placeholder | HS256 signing key — **must be set in prod** |
| `JWT_ACCESS_TTL` | `15m` | Access-token lifetime |
| `JWT_ISSUER` / `JWT_AUDIENCE` | `asc-3d-takeoff` / `…-api` | JWT `iss` / `aud` |
| `REFRESH_TTL_DAYS` | `30` | Refresh-token / session lifetime |
| `REFRESH_COOKIE_NAME` | `asc_rt` | Refresh cookie name |
| `COOKIE_SECURE` | `false` (forced `true` in prod) | HTTPS-only cookie |
| `COOKIE_SAMESITE` | `strict` | CSRF mitigation |
| `COOKIE_PATH` | `/auth` | Cookie scope |
| `COOKIE_DOMAIN` | unset | Host-only cookie when unset |
| `ARGON2_MEMORY_COST` / `_TIME_COST` / `_PARALLELISM` | `19456` / `2` / `1` | Argon2id params (sync with seed) |

`assertProdSecrets()` (called by `mountAuth`) refuses to boot production on the dev secret.

### New dependencies (declared, not installed in this phase)
`jsonwebtoken`, `cookie-parser`, `zod` were added to `server/package.json`; `argon2` was
already present. Install with `npm install` in `server/` when the environment is ready.

---

## 10. Security checklist

- [x] Argon2id with OWASP-baseline parameters; bcrypt eliminated.
- [x] Passwords stored as self-describing PHC hashes; transparent rehash on policy change.
- [x] Access tokens short-lived, signed, `iss`/`aud` validated, `type` checked.
- [x] Refresh tokens opaque, stored only as SHA-256, httpOnly + SameSite + Secure (prod).
- [x] Rotation on every refresh; reuse detection revokes the session family.
- [x] Generic credential errors + dummy-hash verify to prevent account enumeration.
- [x] `passwordHash` never leaves the service boundary (`toPublicUser` whitelist).
- [x] Inactive/soft-deleted accounts rejected at login, refresh, and `/auth/me`.
- [x] Unknown errors masked as `500`; only typed errors expose messages.

### Known follow-ups (future phases)
- Login rate limiting / lockout and audit logging.
- Registration, password reset, email verification, MFA.
- Request-scoped RLS-bound Prisma client (data-layer phase).
- Optional CSRF token if the cookie ever needs `SameSite=None` (cross-site API).

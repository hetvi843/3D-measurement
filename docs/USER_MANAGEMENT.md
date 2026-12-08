# User Management (Settings → User Management)

Tenant-aware CRUD for the people who can access a workspace. Built as an additive extension
of the existing authentication + multi-tenancy foundation — **no auth, refresh-rotation,
password-reset, RLS, role or tenant-isolation code was rewritten.** It reuses the same
patterns as the other domain modules (Project, Building, …) and the existing
`PasswordService` / `PasswordResetService` / `RefreshTokenRepository`.

## Roles

| Capability                         | SUPER_ADMIN | COMPANY_ADMIN | INSPECTOR |
| ---------------------------------- | :---------: | :-----------: | :-------: |
| View users                         | every company | own company | own company (read-only) |
| Create / edit / delete             | ✅ any company | ✅ own company | ❌ |
| Reset password / activate-deactivate | ✅ | ✅ | ❌ |
| Assign the SUPER_ADMIN role        | ✅ | ❌ | ❌ |
| Choose a user's company            | ✅ | ❌ (pinned to own) | ❌ |

`VIEWER` has no access to the module (403).

## API (mounted at `/api/users`)

| Method | Path                          | Role gate            | Notes |
| ------ | ----------------------------- | -------------------- | ----- |
| GET    | `/users`                      | COMPANY_ADMIN, INSPECTOR | search / role / status / company filters, sort, pagination |
| GET    | `/users/:id`                  | COMPANY_ADMIN, INSPECTOR | |
| POST   | `/users`                      | COMPANY_ADMIN        | returns `{ data, temporaryPassword? , invited? }` |
| PUT    | `/users/:id`                  | COMPANY_ADMIN        | email immutable |
| PATCH  | `/users/:id/status`           | COMPANY_ADMIN        | `{ isActive }` |
| POST   | `/users/:id/reset-password`   | COMPANY_ADMIN        | `{ mode: 'temporary' \| 'link' }` |
| DELETE | `/users/:id`                  | COMPANY_ADMIN        | soft delete (`deletedAt`) |

`SUPER_ADMIN` passes every `requireRole` gate. Finer rules (below) live in the service, not
the route.

## Tenant isolation & context

`UserManagementService` derives its own `TenantContext` from the principal (like
`CompanyService`), so the router does **not** use `resolveTenant`:

- **COMPANY_ADMIN / INSPECTOR** → a **scoped** context. Every query runs through
  `scopedTransaction` → app-layer `companyId` injection **and** Postgres RLS. They can only
  ever see/mutate their own company's users.
- **SUPER_ADMIN** → a **global** context (RLS `is_super_admin = on`); they see and manage
  every company's users and pick the target company per user in the form.

The only non-scoped query is the global e-mail uniqueness check (`users.email` is a global
unique key); it returns a boolean only, disclosing no cross-tenant data.

## Business rules (in the service)

- Only a SUPER_ADMIN may create/assign the `SUPER_ADMIN` role.
- A COMPANY_ADMIN can never place/move a user in another company; a SUPER_ADMIN must name the
  target company for a tenant role (a SUPER_ADMIN account has no company).
- **Safety floors** — you cannot delete/deactivate/demote **yourself**, the **last
  COMPANY_ADMIN** of a company, or the **final SUPER_ADMIN**.
- Deactivating, deleting, or changing a user's role/company **revokes their refresh tokens**
  (existing sessions end; a deactivated user is already blocked from login/refresh by
  `AuthService`).

## Passwords (no duplicated logic)

- **Create** — `generate`: a strong temporary password (meets the reset-password policy) is
  hashed with the existing `PasswordService` and returned **once**. `invite`: the account is
  created with an unguessable hash, then the existing `PasswordResetService.requestReset`
  issues a set-password link.
- **Reset** — `temporary`: new temporary password (returned once) + all sessions revoked.
  `link`: delegates to `PasswordResetService.requestReset` (same flow as "forgot password").

Password hashes never cross the API boundary (`toApiUser` is a whitelist).

## Database change

One additive, nullable column: `users.phone` (migration
`20260703120000_add_user_phone`). No RLS change — `users` already has its `tenant_isolation`
policy from `0002_rls_policies`.

## Frontend

`Settings → User Management` (`/settings/users`). Pages: `Users.jsx` (list), `UserForm.jsx`
(create/edit), `UserDetails.jsx`. Components: `users/ResetPasswordDialog.jsx`,
`users/CredentialDialog.jsx`; the table/filters/pagination/confirm reuse the shared UI kit
(`ListView`, `DataTable`, `Pagination`, `ConfirmDialog`, `StatusBadge`). Form rules mirror
the DTO in `client/src/utils/userForm.js`.

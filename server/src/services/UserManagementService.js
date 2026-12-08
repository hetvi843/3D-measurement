// ASC 3D Takeoff — UserManagementService.
//
// Business logic for the Settings → User Management module. Controllers stay thin: they
// pass the authenticated principal (req.auth) + the validated DTO here and get API-ready
// objects back. This layer owns every rule that a Zod schema cannot express:
//
//   • Tenant isolation — a COMPANY_ADMIN acts within a GLOBAL-vs-SCOPED context derived
//     from their principal (see #contextFor), so they can only ever see/touch their own
//     company's users. A SUPER_ADMIN operates globally (RLS is_super_admin=on).
//   • Role authorization — only a SUPER_ADMIN may create/assign the SUPER_ADMIN role.
//   • Company targeting — a COMPANY_ADMIN can never place a user in another company; a
//     SUPER_ADMIN must name the target company for a tenant-scoped role.
//   • Safety floors — you cannot delete/deactivate/demote yourself, the last COMPANY_ADMIN
//     of a company, or the final SUPER_ADMIN (never lock everyone out).
//   • Password handling — reuses PasswordService (argon2 hashing) and, for the "send reset
//     link" path, the existing PasswordResetService. No admin-chosen plaintext is accepted;
//     a generated temporary password is returned to the admin exactly once.
//
// It is framework-agnostic (no req/res) and delegates all persistence to
// UserManagementRepository. Password hashes NEVER cross the API boundary (see toApiUser).

import crypto from 'node:crypto';

import { userManagementRepository } from '../repositories/UserManagementRepository.js';
import { refreshTokenRepository } from '../repositories/RefreshTokenRepository.js';
import { passwordService } from './PasswordService.js';
import { passwordResetService } from './PasswordResetService.js';
import { emailService } from './EmailService.js';
import { TenantContext } from '../tenancy/TenantContext.js';
import { authConfig } from '../auth/auth.config.js';
import { NotFoundError, ConflictError, BadRequestError } from '../lib/AppError.js';
import { ForbiddenError } from '../auth/auth.errors.js';

const TENANT_ROLES = ['COMPANY_ADMIN', 'INSPECTOR', 'VIEWER']; // roles that need a company

export class UserManagementService {
  constructor({
    repo = userManagementRepository,
    refreshTokens = refreshTokenRepository,
    passwords = passwordService,
    passwordReset = passwordResetService,
    email = emailService,
  } = {}) {
    this.repo = repo;
    this.refreshTokens = refreshTokens;
    this.passwords = passwords;
    this.passwordReset = passwordReset;
    this.email = email;
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  /**
   * Paginated, filtered list of users the caller may see. A SUPER_ADMIN sees every
   * company's users (and may narrow with query.companyId); a COMPANY_ADMIN/INSPECTOR sees
   * only their own company's users (enforced by the scoped context).
   * @param {AuthPrincipal} auth
   * @param {object} query validated list-query DTO
   */
  async list(auth, query = {}) {
    const context = this.#contextFor(auth);
    // An ordinary user must never widen their scope via a companyId filter; ignore it for
    // non-super-admins (their context is already company-scoped).
    const opts = auth.isSuperAdmin ? query : { ...query, companyId: undefined };
    const { items, total, page, pageSize } = await this.repo.list(context, opts);
    return {
      data: items.map(toApiUser),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /**
   * One user by id or 404. Cross-tenant ids are indistinguishable from missing ones.
   * @param {AuthPrincipal} auth
   * @param {string} id
   */
  async getById(auth, id) {
    const context = this.#contextFor(auth);
    const user = await this.repo.getById(context, id);
    if (!user) throw new NotFoundError('User not found', 'USER_NOT_FOUND');
    return toApiUser(user);
  }

  // -------------------------------------------------------------------------
  // Create
  // -------------------------------------------------------------------------

  /**
   * Create a user. Returns { user, temporaryPassword? , invited? }.
   * @param {AuthPrincipal} auth
   * @param {object} dto validated create DTO
   */
  async create(auth, dto) {
    assertRoleAssignable(auth, dto.role);
    const companyId = resolveCompanyForRole(auth, dto.role, dto.companyId);

    if (await this.repo.emailExists(dto.email)) {
      throw new ConflictError('A user with this email already exists', {
        code: 'EMAIL_TAKEN',
      });
    }

    // Every user needs a password hash at creation (passwordHash is NOT NULL). For the
    // "invite" path we set an unguessable random hash and then issue a reset link.
    const isInvite = dto.passwordMode === 'invite';
    const temporaryPassword = isInvite ? null : generateTemporaryPassword();
    const passwordHash = await this.passwords.hash(
      temporaryPassword ?? crypto.randomBytes(48).toString('base64url')
    );

    const context = this.#contextFor(auth);
    let created;
    try {
      created = await this.repo.create(context, {
        firstName: dto.firstName,
        lastName: dto.lastName,
        email: dto.email,
        phone: dto.phone ?? null,
        role: dto.role,
        isActive: dto.isActive ?? true,
        companyId,
        passwordHash,
      });
    } catch (err) {
      throw mapPrismaError(err);
    }

    if (isInvite) {
      // Reuse the existing password-reset flow to deliver a set-password link by email.
      // Best-effort — the account already exists and the admin can re-trigger from the row.
      try {
        await this.passwordReset.requestReset(created.email);
      } catch {
        /* non-fatal: the admin can trigger a reset from the user's row */
      }
    } else {
      // Temporary-password path: the admin hands over the generated password out-of-band, so
      // send a notification (no password inside) that the account exists + where to sign in.
      // Best-effort; email delivery must never block user creation.
      try {
        await this.email.sendAccountCreated({
          email: created.email,
          firstName: created.firstName,
          loginUrl: authConfig.frontend.baseUrl,
        });
      } catch {
        /* non-fatal */
      }
    }

    return {
      user: toApiUser(created),
      ...(temporaryPassword ? { temporaryPassword } : {}),
      ...(isInvite ? { invited: true } : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Update
  // -------------------------------------------------------------------------

  /**
   * Update a user (partial). Email is not editable here.
   * @param {AuthPrincipal} auth
   * @param {string} id
   * @param {object} dto validated update DTO
   */
  async update(auth, id, dto) {
    const context = this.#contextFor(auth);
    const target = await this.repo.getById(context, id);
    if (!target) throw new NotFoundError('User not found', 'USER_NOT_FOUND');

    const patch = {};
    if (dto.firstName !== undefined) patch.firstName = dto.firstName;
    if (dto.lastName !== undefined) patch.lastName = dto.lastName;
    if (dto.phone !== undefined) patch.phone = dto.phone ?? null;

    // Role + company coherence. effectiveRole/effectiveCompanyId describe the row AFTER the
    // update, which the safety-floor checks below reason about.
    const roleChanging = dto.role !== undefined && dto.role !== target.role;
    const effectiveRole = dto.role ?? target.role;

    if (roleChanging) {
      assertRoleAssignable(auth, dto.role);
      patch.role = dto.role;
    }

    let companyChanging = false;
    if (effectiveRole === 'SUPER_ADMIN') {
      // A super admin has no owning company.
      if (target.companyId !== null || dto.companyId != null) {
        patch.companyId = null;
        companyChanging = target.companyId !== null;
      }
    } else {
      // Tenant role. Only a SUPER_ADMIN may move a user between companies.
      if (dto.companyId !== undefined && dto.companyId !== null) {
        if (!auth.isSuperAdmin && dto.companyId !== auth.companyId) {
          throw new ForbiddenError('You cannot move a user to another company');
        }
        if (dto.companyId !== target.companyId) {
          patch.companyId = dto.companyId;
          companyChanging = true;
        }
      }
      // Demoting a SUPER_ADMIN to a tenant role requires naming the destination company.
      const resultingCompany = patch.companyId ?? target.companyId;
      if (resultingCompany == null) {
        throw new BadRequestError('A company is required for this role', {
          code: 'COMPANY_REQUIRED',
        });
      }
    }

    let deactivating = false;
    if (dto.isActive !== undefined && dto.isActive !== target.isActive) {
      if (dto.isActive === false) {
        if (id === auth.userId) {
          throw new BadRequestError('You cannot deactivate your own account', {
            code: 'CANNOT_DEACTIVATE_SELF',
          });
        }
        deactivating = true;
      }
      patch.isActive = dto.isActive;
    }

    // Safety floor: if this edit removes the last active admin, refuse. "Removing" =
    // demoting away from the admin role OR deactivating while still holding it.
    const losingAdminRole = roleChanging && isAdminRole(target.role) && !isAdminRole(effectiveRole);
    if (deactivating || losingAdminRole) {
      await this.#assertNotLastAdmin(context, target, { activeOnly: true });
    }

    if (Object.keys(patch).length === 0) {
      // Nothing actually changed (e.g. same values submitted) — return the current row.
      return toApiUser(target);
    }

    let updated;
    try {
      updated = await this.repo.update(context, id, patch);
    } catch (err) {
      throw mapPrismaError(err);
    }
    if (!updated) throw new NotFoundError('User not found', 'USER_NOT_FOUND');

    // Any change that invalidates the user's existing sessions (deactivation, role or
    // company change → their JWT claims are now stale) revokes their refresh tokens so the
    // next silent refresh forces a fresh login with correct claims.
    if (deactivating || roleChanging || companyChanging) {
      await this.refreshTokens.revokeAllForUser(id);
    }

    return toApiUser(updated);
  }

  // -------------------------------------------------------------------------
  // Status (activate / deactivate)
  // -------------------------------------------------------------------------

  /**
   * Activate or deactivate a user. Deactivated users cannot log in or refresh (enforced by
   * AuthService); we also revoke their live sessions immediately.
   * @param {AuthPrincipal} auth
   * @param {string} id
   * @param {boolean} isActive
   */
  async setStatus(auth, id, isActive) {
    const context = this.#contextFor(auth);
    const target = await this.repo.getById(context, id);
    if (!target) throw new NotFoundError('User not found', 'USER_NOT_FOUND');

    if (isActive === target.isActive) {
      return toApiUser(target); // no-op
    }

    if (isActive === false) {
      if (id === auth.userId) {
        throw new BadRequestError('You cannot deactivate your own account', {
          code: 'CANNOT_DEACTIVATE_SELF',
        });
      }
      await this.#assertNotLastAdmin(context, target, { activeOnly: true });
    }

    const updated = await this.repo.update(context, id, { isActive });
    if (!updated) throw new NotFoundError('User not found', 'USER_NOT_FOUND');

    if (isActive === false) {
      await this.refreshTokens.revokeAllForUser(id);
    }
    return toApiUser(updated);
  }

  // -------------------------------------------------------------------------
  // Delete (soft)
  // -------------------------------------------------------------------------

  /**
   * Soft-delete a user. Guarded against self-deletion and against removing the last
   * COMPANY_ADMIN of a company / the final SUPER_ADMIN.
   * @param {AuthPrincipal} auth
   * @param {string} id
   */
  async remove(auth, id) {
    if (id === auth.userId) {
      throw new BadRequestError('You cannot delete your own account', {
        code: 'CANNOT_DELETE_SELF',
      });
    }

    const context = this.#contextFor(auth);
    const target = await this.repo.getById(context, id);
    if (!target) throw new NotFoundError('User not found', 'USER_NOT_FOUND');

    // Deletion removes the row entirely, so the floor check counts ALL non-deleted admins
    // (active or not), not just active ones.
    await this.#assertNotLastAdmin(context, target, { activeOnly: false });

    const count = await this.repo.softDelete(context, id);
    if (count === 0) throw new NotFoundError('User not found', 'USER_NOT_FOUND');

    // Kill any live sessions for the deleted account.
    await this.refreshTokens.revokeAllForUser(id);
  }

  // -------------------------------------------------------------------------
  // Reset password
  // -------------------------------------------------------------------------

  /**
   * Reset a user's password. Three modes:
   *   • 'temporary' — generate a strong temporary password, set it, revoke all sessions,
   *                   and return it ONCE so the admin can hand it over.
   *   • 'manual'    — set an admin-chosen password (already policy-validated by the DTO),
   *                   revoke all sessions. Nothing is echoed back (the admin already has it).
   *   • 'link'      — reuse the existing PasswordResetService to issue a reset link
   *                   (emailed when SMTP is configured; logged server-side otherwise).
   * @param {AuthPrincipal} auth
   * @param {string} id
   * @param {'temporary'|'manual'|'link'} mode
   * @param {string} [manualPassword] required when mode === 'manual'
   */
  async resetPassword(auth, id, mode = 'temporary', manualPassword = null) {
    const context = this.#contextFor(auth);
    const target = await this.repo.getById(context, id);
    if (!target) throw new NotFoundError('User not found', 'USER_NOT_FOUND');

    if (mode === 'link') {
      // Delegates to the shared reset flow — no duplicated token/hash logic here.
      await this.passwordReset.requestReset(target.email);
      return { sent: true, email: target.email };
    }

    if (mode === 'manual') {
      const passwordHash = await this.passwords.hash(manualPassword);
      const updated = await this.repo.update(context, id, { passwordHash });
      if (!updated) throw new NotFoundError('User not found', 'USER_NOT_FOUND');
      await this.refreshTokens.revokeAllForUser(id);
      return { updated: true };
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.passwords.hash(temporaryPassword);
    const updated = await this.repo.update(context, id, { passwordHash });
    if (!updated) throw new NotFoundError('User not found', 'USER_NOT_FOUND');

    // Force re-login everywhere with the new credential.
    await this.refreshTokens.revokeAllForUser(id);
    return { temporaryPassword };
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * The TenantContext this principal acts within:
   *   • SUPER_ADMIN → global/unscoped (companyId null) — sees & manages every company.
   *   • otherwise   → scoped to their own company.
   * (Impersonation via X-Company-Id is intentionally NOT used here — a super admin manages
   * users globally and picks the target company per-user in the form.)
   */
  #contextFor(auth) {
    return TenantContext.fromAuth(auth);
  }

  /**
   * Throw if the pending change would remove the last surviving admin the system needs:
   *   • COMPANY_ADMIN target → there must remain ≥1 in that company.
   *   • SUPER_ADMIN target   → there must remain ≥1 globally.
   * `activeOnly` counts only active admins (for deactivate/demote) vs all non-deleted ones
   * (for delete).
   */
  async #assertNotLastAdmin(context, target, { activeOnly }) {
    if (target.role === 'COMPANY_ADMIN') {
      const count = await this.repo.countByRole(context, {
        role: 'COMPANY_ADMIN',
        companyId: target.companyId ?? undefined,
        activeOnly,
      });
      if (count <= 1) {
        throw new BadRequestError(
          'This is the last company administrator — assign another admin first',
          { code: 'LAST_COMPANY_ADMIN' }
        );
      }
    } else if (target.role === 'SUPER_ADMIN') {
      const count = await this.repo.countByRole(context, {
        role: 'SUPER_ADMIN',
        activeOnly,
      });
      if (count <= 1) {
        throw new BadRequestError(
          'This is the final super administrator and cannot be removed',
          { code: 'LAST_SUPER_ADMIN' }
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for unit testing)
// ---------------------------------------------------------------------------

/** @typedef {{ userId: string, companyId: string|null, role: string, isSuperAdmin: boolean }} AuthPrincipal */

export function isAdminRole(role) {
  return role === 'COMPANY_ADMIN' || role === 'SUPER_ADMIN';
}

/**
 * Only a SUPER_ADMIN may create/assign the SUPER_ADMIN role. Throws ForbiddenError otherwise.
 * @param {AuthPrincipal} auth
 * @param {string} role role being assigned
 */
export function assertRoleAssignable(auth, role) {
  if (role === 'SUPER_ADMIN' && !auth.isSuperAdmin) {
    throw new ForbiddenError('Only a super administrator can assign the Super Admin role');
  }
}

/**
 * Resolve the companyId a new user should belong to, applying tenant rules:
 *   • SUPER_ADMIN role  → null (cross-tenant; no owning company).
 *   • tenant role, actor SUPER_ADMIN     → must name a company (bodyCompanyId required).
 *   • tenant role, actor COMPANY_ADMIN   → forced to the actor's own company; naming a
 *                                          different one is forbidden.
 * @param {AuthPrincipal} auth
 * @param {string} role
 * @param {string|null|undefined} bodyCompanyId
 * @returns {string|null}
 */
export function resolveCompanyForRole(auth, role, bodyCompanyId) {
  if (role === 'SUPER_ADMIN') return null;

  if (!TENANT_ROLES.includes(role)) {
    // Defensive — the DTO enum should already prevent this.
    throw new BadRequestError('Unknown role', { code: 'INVALID_ROLE' });
  }

  if (auth.isSuperAdmin) {
    if (!bodyCompanyId) {
      throw new BadRequestError('A company is required for this role', {
        code: 'COMPANY_REQUIRED',
      });
    }
    return bodyCompanyId;
  }

  // COMPANY_ADMIN: always their own company, never another.
  if (bodyCompanyId && bodyCompanyId !== auth.companyId) {
    throw new ForbiddenError('You cannot create a user in another company');
  }
  if (!auth.companyId) {
    throw new BadRequestError('Your account is not associated with a company', {
      code: 'USER_HAS_NO_COMPANY',
    });
  }
  return auth.companyId;
}

// Character classes for the generated temporary password. Excludes visually ambiguous
// glyphs (0/O, 1/l/I) so a password read off a screen and typed back is less error-prone.
const TMP_LOWER = 'abcdefghjkmnpqrstuvwxyz';
const TMP_UPPER = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const TMP_DIGIT = '23456789';
const TMP_SYMBOL = '!@#$%*?';
const TMP_ALL = TMP_LOWER + TMP_UPPER + TMP_DIGIT + TMP_SYMBOL;

function pick(alphabet) {
  return alphabet[crypto.randomInt(alphabet.length)];
}

/**
 * A strong temporary password that satisfies the reset-password policy (≥8 chars, and at
 * least one lowercase, uppercase and digit — see auth.dto.js newPasswordSchema). 16 chars,
 * guaranteed to include each required class, then shuffled so class positions are random.
 * @returns {string}
 */
export function generateTemporaryPassword(length = 16) {
  const chars = [pick(TMP_LOWER), pick(TMP_UPPER), pick(TMP_DIGIT), pick(TMP_SYMBOL)];
  while (chars.length < length) chars.push(pick(TMP_ALL));
  // Fisher–Yates shuffle with a CSPRNG so the required classes aren't always first.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/**
 * Shape a Prisma User row for the API. WHITELIST (not blacklist): the password hash and
 * soft-delete bookkeeping can never leak because they are simply not copied.
 */
export function toApiUser(u) {
  if (!u) return u;
  return {
    id: u.id,
    firstName: u.firstName,
    lastName: u.lastName,
    email: u.email,
    phone: u.phone ?? null,
    role: u.role,
    isActive: u.isActive,
    companyId: u.companyId ?? null,
    company: u.company ? { id: u.company.id, name: u.company.name, slug: u.company.slug } : null,
    lastLoginAt: u.lastLoginAt ?? null,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

/**
 * Translate known Prisma errors to AppErrors. P2002 = unique constraint (users.email) → 409.
 */
function mapPrismaError(err) {
  if (err?.code === 'P2002') {
    return new ConflictError('A user with this email already exists', {
      code: 'EMAIL_TAKEN',
    });
  }
  return err;
}

export const userManagementService = new UserManagementService();
export default userManagementService;

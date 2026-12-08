// ASC 3D Takeoff — User Management service tests (node:test).
//
// Exercises the business rules that no Zod schema can express, using a fake repository +
// fake collaborators (no database). Covers: role-assignment authorization, company
// targeting, the delete/deactivate safety floors (self / last-company-admin /
// final-super-admin), password delivery modes, session revocation, the temporary-password
// policy, and that the serializer never leaks the password hash.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  UserManagementService,
  assertRoleAssignable,
  resolveCompanyForRole,
  generateTemporaryPassword,
  toApiUser,
  isAdminRole,
} from '../src/services/UserManagementService.js';
import { ForbiddenError } from '../src/auth/auth.errors.js';
import { BadRequestError, ConflictError, NotFoundError } from '../src/lib/AppError.js';
import { resetUserPasswordSchema } from '../src/validators/user.dto.js';

// --- principals -------------------------------------------------------------
const superAdmin = { userId: 'sa-1', companyId: null, role: 'SUPER_ADMIN', isSuperAdmin: true };
const companyAdmin = { userId: 'ca-1', companyId: 'co-1', role: 'COMPANY_ADMIN', isSuperAdmin: false };
const COMPANY_B = 'co-2';

// --- fakes ------------------------------------------------------------------
function makeService(overrides = {}) {
  const calls = { revoked: [], resetLinks: [], created: null, updated: null, deleted: null };

  const repo = {
    users: overrides.users ?? {},
    emailTaken: overrides.emailTaken ?? false,
    counts: overrides.counts ?? {}, // key `${role}:${companyId||'*'}` → number

    async getById(_ctx, id) {
      return this.users[id] ?? null;
    },
    async emailExists() {
      return this.emailTaken;
    },
    async create(_ctx, data) {
      calls.created = data;
      return { id: 'new-1', createdAt: new Date(), updatedAt: new Date(), company: null, ...data };
    },
    async update(_ctx, id, patch) {
      calls.updated = { id, patch };
      const base = this.users[id] ?? { id };
      return { ...base, ...patch, updatedAt: new Date() };
    },
    async softDelete(_ctx, id) {
      calls.deleted = id;
      return 1;
    },
    async countByRole(_ctx, { role, companyId, activeOnly }) {
      const key = `${role}:${companyId || '*'}${activeOnly ? ':active' : ''}`;
      return this.counts[key] ?? this.counts[`${role}:${companyId || '*'}`] ?? 0;
    },
    async list() {
      return { items: Object.values(this.users), total: Object.keys(this.users).length, page: 1, pageSize: 20 };
    },
  };

  const refreshTokens = { async revokeAllForUser(id) { calls.revoked.push(id); } };
  const passwords = { async hash(plain) { return `hash(${plain})`; } };
  const passwordReset = { async requestReset(email) { calls.resetLinks.push(email); } };

  const service = new UserManagementService({ repo, refreshTokens, passwords, passwordReset });
  return { service, repo, calls };
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test('generateTemporaryPassword meets the reset-password policy every time', () => {
  for (let i = 0; i < 200; i++) {
    const pw = generateTemporaryPassword();
    assert.ok(pw.length >= 8, 'length ≥ 8');
    assert.match(pw, /[a-z]/, 'has lowercase');
    assert.match(pw, /[A-Z]/, 'has uppercase');
    assert.match(pw, /[0-9]/, 'has digit');
  }
});

test('toApiUser whitelists fields and never leaks the password hash', () => {
  const api = toApiUser({
    id: 'u1', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@x.com',
    phone: '123', role: 'INSPECTOR', isActive: true, companyId: 'co-1',
    company: { id: 'co-1', name: 'Acme', slug: 'acme' },
    passwordHash: 'TOPSECRET', deletedAt: null, lastLoginAt: null,
    createdAt: new Date(), updatedAt: new Date(),
  });
  assert.equal(api.passwordHash, undefined);
  assert.equal('passwordHash' in api, false);
  assert.equal(api.deletedAt, undefined);
  assert.equal(api.phone, '123');
  assert.deepEqual(api.company, { id: 'co-1', name: 'Acme', slug: 'acme' });
});

test('assertRoleAssignable blocks a company admin from assigning SUPER_ADMIN', () => {
  assert.throws(() => assertRoleAssignable(companyAdmin, 'SUPER_ADMIN'), ForbiddenError);
  assert.doesNotThrow(() => assertRoleAssignable(companyAdmin, 'COMPANY_ADMIN'));
  assert.doesNotThrow(() => assertRoleAssignable(superAdmin, 'SUPER_ADMIN'));
});

test('resolveCompanyForRole enforces company-targeting rules', () => {
  // SUPER_ADMIN role → no owning company.
  assert.equal(resolveCompanyForRole(superAdmin, 'SUPER_ADMIN', null), null);
  // super admin must name a company for a tenant role.
  assert.throws(() => resolveCompanyForRole(superAdmin, 'INSPECTOR', undefined), BadRequestError);
  assert.equal(resolveCompanyForRole(superAdmin, 'INSPECTOR', COMPANY_B), COMPANY_B);
  // company admin is forced to their own company…
  assert.equal(resolveCompanyForRole(companyAdmin, 'VIEWER', undefined), 'co-1');
  assert.equal(resolveCompanyForRole(companyAdmin, 'VIEWER', 'co-1'), 'co-1');
  // …and cannot target another company.
  assert.throws(() => resolveCompanyForRole(companyAdmin, 'VIEWER', COMPANY_B), ForbiddenError);
});

test('isAdminRole recognizes both admin roles', () => {
  assert.equal(isAdminRole('SUPER_ADMIN'), true);
  assert.equal(isAdminRole('COMPANY_ADMIN'), true);
  assert.equal(isAdminRole('INSPECTOR'), false);
  assert.equal(isAdminRole('VIEWER'), false);
});

// ---------------------------------------------------------------------------
// create
// ---------------------------------------------------------------------------

test('create: company admin cannot create a SUPER_ADMIN', async () => {
  const { service } = makeService();
  await assert.rejects(
    () => service.create(companyAdmin, { firstName: 'X', lastName: 'Y', email: 'x@y.com', role: 'SUPER_ADMIN', passwordMode: 'generate' }),
    ForbiddenError
  );
});

test('create: duplicate email → 409 Conflict', async () => {
  const { service } = makeService({ emailTaken: true });
  await assert.rejects(
    () => service.create(companyAdmin, { firstName: 'X', lastName: 'Y', email: 'dupe@y.com', role: 'VIEWER', passwordMode: 'generate' }),
    ConflictError
  );
});

test('create (generate): returns a one-time temporary password and stamps company from actor', async () => {
  const { service, calls } = makeService();
  const res = await service.create(companyAdmin, {
    firstName: 'New', lastName: 'User', email: 'new@co1.com', role: 'INSPECTOR', passwordMode: 'generate',
  });
  assert.ok(res.temporaryPassword && res.temporaryPassword.length >= 8);
  assert.equal(res.user.email, 'new@co1.com');
  assert.equal(calls.created.companyId, 'co-1'); // forced to the admin's own company
  assert.equal(calls.created.passwordHash, `hash(${res.temporaryPassword})`);
  assert.equal(calls.resetLinks.length, 0);
});

test('create (invite): sends a reset link instead of returning a password', async () => {
  const { service, calls } = makeService();
  const res = await service.create(superAdmin, {
    firstName: 'Inv', lastName: 'Ite', email: 'inv@co2.com', role: 'COMPANY_ADMIN', companyId: COMPANY_B, passwordMode: 'invite',
  });
  assert.equal(res.temporaryPassword, undefined);
  assert.equal(res.invited, true);
  assert.deepEqual(calls.resetLinks, ['inv@co2.com']);
  assert.equal(calls.created.companyId, COMPANY_B);
});

// ---------------------------------------------------------------------------
// delete (soft)
// ---------------------------------------------------------------------------

test('remove: cannot delete yourself', async () => {
  const { service } = makeService({ users: { 'ca-1': { id: 'ca-1', role: 'COMPANY_ADMIN', companyId: 'co-1' } } });
  await assert.rejects(() => service.remove(companyAdmin, 'ca-1'), (e) =>
    e instanceof BadRequestError && e.code === 'CANNOT_DELETE_SELF');
});

test('remove: cannot delete the last COMPANY_ADMIN of a company', async () => {
  const { service } = makeService({
    users: { 'other-admin': { id: 'other-admin', role: 'COMPANY_ADMIN', companyId: 'co-1' } },
    counts: { 'COMPANY_ADMIN:co-1': 1 },
  });
  await assert.rejects(() => service.remove(companyAdmin, 'other-admin'), (e) =>
    e instanceof BadRequestError && e.code === 'LAST_COMPANY_ADMIN');
});

test('remove: cannot delete the final SUPER_ADMIN', async () => {
  const { service } = makeService({
    users: { 'sa-2': { id: 'sa-2', role: 'SUPER_ADMIN', companyId: null } },
    counts: { 'SUPER_ADMIN:*': 1 },
  });
  await assert.rejects(() => service.remove(superAdmin, 'sa-2'), (e) =>
    e instanceof BadRequestError && e.code === 'LAST_SUPER_ADMIN');
});

test('remove: deletes a non-last user and revokes their sessions', async () => {
  const { service, calls } = makeService({
    users: { 'u9': { id: 'u9', role: 'INSPECTOR', companyId: 'co-1' } },
  });
  await service.remove(companyAdmin, 'u9');
  assert.equal(calls.deleted, 'u9');
  assert.deepEqual(calls.revoked, ['u9']);
});

test('remove: 404 for a user outside the caller scope', async () => {
  const { service } = makeService({ users: {} });
  await assert.rejects(() => service.remove(companyAdmin, 'ghost'), NotFoundError);
});

// ---------------------------------------------------------------------------
// setStatus
// ---------------------------------------------------------------------------

test('setStatus: cannot deactivate yourself', async () => {
  const { service } = makeService({ users: { 'ca-1': { id: 'ca-1', role: 'COMPANY_ADMIN', companyId: 'co-1', isActive: true } } });
  await assert.rejects(() => service.setStatus(companyAdmin, 'ca-1', false), (e) =>
    e instanceof BadRequestError && e.code === 'CANNOT_DEACTIVATE_SELF');
});

test('setStatus: cannot deactivate the last active COMPANY_ADMIN', async () => {
  const { service } = makeService({
    users: { 'admin-b': { id: 'admin-b', role: 'COMPANY_ADMIN', companyId: 'co-1', isActive: true } },
    counts: { 'COMPANY_ADMIN:co-1:active': 1 },
  });
  await assert.rejects(() => service.setStatus(companyAdmin, 'admin-b', false), (e) =>
    e instanceof BadRequestError && e.code === 'LAST_COMPANY_ADMIN');
});

test('setStatus: deactivating a normal user revokes their sessions', async () => {
  const { service, calls } = makeService({
    users: { 'u5': { id: 'u5', role: 'VIEWER', companyId: 'co-1', isActive: true } },
  });
  const res = await service.setStatus(companyAdmin, 'u5', false);
  assert.equal(res.isActive, false);
  assert.deepEqual(calls.revoked, ['u5']);
});

test('setStatus: reactivating does not require a floor check and skips revocation', async () => {
  const { service, calls } = makeService({
    users: { 'u5': { id: 'u5', role: 'VIEWER', companyId: 'co-1', isActive: false } },
  });
  const res = await service.setStatus(companyAdmin, 'u5', true);
  assert.equal(res.isActive, true);
  assert.deepEqual(calls.revoked, []);
});

// ---------------------------------------------------------------------------
// reset password
// ---------------------------------------------------------------------------

test('resetPassword (temporary): sets a new hash, revokes sessions, returns the password', async () => {
  const { service, calls } = makeService({
    users: { 'u7': { id: 'u7', role: 'INSPECTOR', companyId: 'co-1', email: 'u7@co1.com' } },
  });
  const res = await service.resetPassword(companyAdmin, 'u7', 'temporary');
  assert.ok(res.temporaryPassword.length >= 8);
  assert.equal(calls.updated.patch.passwordHash, `hash(${res.temporaryPassword})`);
  assert.deepEqual(calls.revoked, ['u7']);
});

test('resetPassword (link): delegates to the shared reset flow', async () => {
  const { service, calls } = makeService({
    users: { 'u7': { id: 'u7', role: 'INSPECTOR', companyId: 'co-1', email: 'u7@co1.com' } },
  });
  const res = await service.resetPassword(companyAdmin, 'u7', 'link');
  assert.equal(res.sent, true);
  assert.deepEqual(calls.resetLinks, ['u7@co1.com']);
  assert.deepEqual(calls.revoked, []); // the link flow revokes on completion, not now
});

test('resetUserPasswordSchema: manual requires a policy-compliant password', () => {
  // manual with a valid password passes
  assert.equal(resetUserPasswordSchema.safeParse({ mode: 'manual', password: 'Manual123' }).success, true);
  // manual without a password fails
  assert.equal(resetUserPasswordSchema.safeParse({ mode: 'manual' }).success, false);
  // manual with a weak password fails the policy
  assert.equal(resetUserPasswordSchema.safeParse({ mode: 'manual', password: 'weak' }).success, false);
  // a password is not allowed for non-manual modes
  assert.equal(resetUserPasswordSchema.safeParse({ mode: 'temporary', password: 'Manual123' }).success, false);
  // temporary/link without a password still pass
  assert.equal(resetUserPasswordSchema.safeParse({ mode: 'temporary' }).success, true);
  assert.equal(resetUserPasswordSchema.safeParse({ mode: 'link' }).success, true);
});

test('resetPassword (manual): sets the admin-chosen password and revokes sessions', async () => {
  const { service, calls } = makeService({
    users: { 'u7': { id: 'u7', role: 'INSPECTOR', companyId: 'co-1', email: 'u7@co1.com' } },
  });
  const res = await service.resetPassword(companyAdmin, 'u7', 'manual', 'Manual123');
  assert.equal(res.updated, true);
  assert.equal(res.temporaryPassword, undefined); // the password is never echoed back
  assert.equal(calls.updated.patch.passwordHash, 'hash(Manual123)');
  assert.deepEqual(calls.revoked, ['u7']);
});

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

test('update: company admin cannot promote a user to SUPER_ADMIN', async () => {
  const { service } = makeService({
    users: { 'u3': { id: 'u3', role: 'VIEWER', companyId: 'co-1', isActive: true } },
  });
  await assert.rejects(() => service.update(companyAdmin, 'u3', { role: 'SUPER_ADMIN' }), ForbiddenError);
});

test('update: role/company change revokes the edited user sessions', async () => {
  const { service, calls } = makeService({
    users: { 'u3': { id: 'u3', role: 'VIEWER', companyId: 'co-1', isActive: true } },
  });
  await service.update(companyAdmin, 'u3', { role: 'INSPECTOR' });
  assert.deepEqual(calls.revoked, ['u3']);
});

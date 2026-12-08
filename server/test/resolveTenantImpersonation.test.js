// ASC 3D Takeoff — resolveTenant X-Company-Id handling.
//
// The SUPER_ADMIN tenant-bootstrap fix relies on the EXISTING (unchanged) behavior that a
// super admin who sends X-Company-Id becomes scoped to that company, while ordinary users
// ignore the header and stay on their own token company. These tests pin that contract so
// the frontend bootstrap keeps working and the backend guard is never weakened.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTenant } from '../src/middleware/resolveTenant.js';

function run(auth, headers = {}) {
  const req = { auth, headers };
  let nextErr;
  resolveTenant(req, {}, (e) => {
    nextErr = e;
  });
  return { req, nextErr };
}

test('super admin WITH X-Company-Id is scoped to that company', () => {
  const { req, nextErr } = run(
    { userId: 'u1', companyId: null, role: 'SUPER_ADMIN', isSuperAdmin: true },
    { 'x-company-id': 'company-123' }
  );
  assert.equal(nextErr, undefined);
  assert.equal(req.tenant.companyId, 'company-123');
  assert.equal(req.tenant.isScoped, true);
});

test('super admin WITHOUT X-Company-Id stays unscoped (global)', () => {
  const { req, nextErr } = run(
    { userId: 'u1', companyId: null, role: 'SUPER_ADMIN', isSuperAdmin: true },
    {}
  );
  assert.equal(nextErr, undefined);
  assert.equal(req.tenant.companyId, null);
  assert.equal(req.tenant.isScoped, false);
});

test('ordinary user ignores X-Company-Id and uses their token company', () => {
  const { req, nextErr } = run(
    { userId: 'u2', companyId: 'own-co', role: 'COMPANY_ADMIN', isSuperAdmin: false },
    { 'x-company-id': 'someone-elses-co' }
  );
  assert.equal(nextErr, undefined);
  assert.equal(req.tenant.companyId, 'own-co');
  assert.equal(req.tenant.isScoped, true);
});

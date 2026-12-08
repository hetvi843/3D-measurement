// ASC 3D Takeoff — requireScopedTenant / guardTenantMutations tests (node:test).
//
// Pins the fix for the unscoped-super-admin create 500: mutations without a scoped
// company are rejected with a 400 BadRequestError BEFORE reaching Prisma, while reads
// and scoped mutations pass through.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  requireScopedTenant,
  guardTenantMutations,
} from '../src/middleware/requireScopedTenant.js';
import { BadRequestError } from '../src/lib/AppError.js';

const scoped = { tenant: { isScoped: true } };
const unscoped = { tenant: { isScoped: false } };

function run(mw, req) {
  return new Promise((resolve) => mw(req, {}, (err) => resolve(err)));
}

test('requireScopedTenant passes a scoped context', async () => {
  const err = await run(requireScopedTenant, { ...scoped });
  assert.equal(err, undefined);
});

test('requireScopedTenant rejects an unscoped context with 400 COMPANY_REQUIRED', async () => {
  const err = await run(requireScopedTenant, { ...unscoped });
  assert.ok(err instanceof BadRequestError);
  assert.equal(err.status, 400);
  assert.equal(err.code, 'COMPANY_REQUIRED');
});

test('requireScopedTenant rejects a missing tenant', async () => {
  const err = await run(requireScopedTenant, {});
  assert.ok(err instanceof BadRequestError);
});

test('guardTenantMutations lets GET/HEAD/OPTIONS through even when unscoped', async () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    const err = await run(guardTenantMutations, { method, ...unscoped });
    assert.equal(err, undefined, `${method} should pass`);
  }
});

test('guardTenantMutations blocks unscoped POST/PUT/PATCH/DELETE', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const err = await run(guardTenantMutations, { method, ...unscoped });
    assert.ok(err instanceof BadRequestError, `${method} should be blocked`);
  }
});

test('guardTenantMutations allows scoped mutations', async () => {
  const err = await run(guardTenantMutations, { method: 'POST', ...scoped });
  assert.equal(err, undefined);
});

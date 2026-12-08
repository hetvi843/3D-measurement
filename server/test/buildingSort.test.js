// ASC 3D Takeoff — building list sort/filter DTO tests (node:test).
//
// Guards the injection-safe sort contract: only whitelisted columns are accepted, an
// arbitrary client value is rejected (never reaches Prisma orderBy), and sane defaults
// apply.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  listBuildingsQuerySchema,
  BUILDING_SORT_FIELDS,
} from '../src/validators/building.dto.js';

test('list query defaults to name ascending, page 1', () => {
  const out = listBuildingsQuerySchema.parse({});
  assert.equal(out.sortBy, 'name');
  assert.equal(out.sortOrder, 'asc');
  assert.equal(out.page, 1);
  assert.equal(out.pageSize, 20);
});

test('accepts every whitelisted sort field and both directions', () => {
  for (const field of BUILDING_SORT_FIELDS) {
    const out = listBuildingsQuerySchema.parse({ sortBy: field, sortOrder: 'desc' });
    assert.equal(out.sortBy, field);
    assert.equal(out.sortOrder, 'desc');
  }
});

test('rejects a non-whitelisted sort field (injection guard)', () => {
  const r = listBuildingsQuerySchema.safeParse({ sortBy: 'passwordHash' });
  assert.equal(r.success, false);
});

test('rejects an invalid sort order', () => {
  const r = listBuildingsQuerySchema.safeParse({ sortOrder: 'sideways' });
  assert.equal(r.success, false);
});

test('coerces pagination and accepts status filter', () => {
  const out = listBuildingsQuerySchema.parse({ page: '3', pageSize: '50', status: 'INACTIVE' });
  assert.equal(out.page, 3);
  assert.equal(out.pageSize, 50);
  assert.equal(out.status, 'INACTIVE');
});

// ASC 3D Takeoff — Company Management service tests (node:test).
//
// Exercises the CompanyService business rules with a fake repository (no database): slug
// derivation + uniqueness, the "can't delete a company that still has users" guard, status
// changes, 404s, and the API serializer. Mirrors the userManagement test style.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CompanyService, toApiCompany } from '../src/services/CompanyService.js';
import { slugify } from '../src/validators/company.dto.js';
import { BadRequestError, ConflictError, NotFoundError } from '../src/lib/AppError.js';

const superAdmin = { userId: 'sa-1', companyId: null, role: 'SUPER_ADMIN', isSuperAdmin: true };

function makeService(overrides = {}) {
  const calls = { created: null, updated: null, deleted: null };
  const repo = {
    companies: overrides.companies ?? {}, // id → row
    slugs: new Set(overrides.slugs ?? []),
    userCounts: overrides.userCounts ?? {}, // companyId → count

    async listPaged(_ctx, opts = {}) {
      const items = Object.values(this.companies);
      return { items, total: items.length, page: opts.page ?? 1, pageSize: opts.pageSize ?? 20 };
    },
    async getById(_ctx, id) {
      return this.companies[id] ?? null;
    },
    async create(_ctx, data) {
      calls.created = data;
      this.slugs.add(data.slug);
      return { id: 'new-1', createdAt: new Date(), updatedAt: new Date(), _count: { users: 0 }, ...data };
    },
    async update(_ctx, id, patch) {
      if (!this.companies[id]) return null;
      calls.updated = { id, patch };
      return { ...this.companies[id], ...patch, _count: { users: 0 }, updatedAt: new Date() };
    },
    async softDelete(_ctx, id) {
      if (!this.companies[id]) return 0;
      calls.deleted = id;
      return 1;
    },
    async slugExists(_ctx, slug, excludeId) {
      // excludeId isn't tracked in this fake set, kept for signature parity.
      return this.slugs.has(slug);
    },
    async activeUserCount(_ctx, companyId) {
      return this.userCounts[companyId] ?? 0;
    },
  };
  const service = new CompanyService(repo);
  return { service, repo, calls };
}

// --- slugify ----------------------------------------------------------------

test('slugify produces URL-safe slugs', () => {
  assert.equal(slugify('Aquila Plumbing & Co.'), 'aquila-plumbing-co');
  assert.equal(slugify('  Multiple   Spaces  '), 'multiple-spaces');
  assert.equal(slugify('ACME'), 'acme');
});

// --- create -----------------------------------------------------------------

test('create derives a slug from the name when omitted', async () => {
  const { service, calls } = makeService();
  const out = await service.create(superAdmin, { name: 'Aquila Plumbing', status: 'ACTIVE' });
  assert.equal(calls.created.slug, 'aquila-plumbing');
  assert.equal(out.name, 'Aquila Plumbing');
  assert.equal(out.status, 'ACTIVE');
});

test('create de-duplicates a derived slug with a numeric suffix', async () => {
  const { service, calls } = makeService({ slugs: ['aquila-plumbing'] });
  await service.create(superAdmin, { name: 'Aquila Plumbing' });
  assert.equal(calls.created.slug, 'aquila-plumbing-2');
});

test('create rejects an explicit slug that is already taken', async () => {
  const { service } = makeService({ slugs: ['taken'] });
  await assert.rejects(
    () => service.create(superAdmin, { name: 'X', slug: 'taken' }),
    (err) => err instanceof ConflictError && err.code === 'COMPANY_SLUG_TAKEN'
  );
});

// --- update / status --------------------------------------------------------

test('update 404s for an unknown company', async () => {
  const { service } = makeService();
  await assert.rejects(
    () => service.update(superAdmin, 'missing', { name: 'Y' }),
    (err) => err instanceof NotFoundError
  );
});

test('setStatus updates the status', async () => {
  const { service, calls } = makeService({
    companies: { 'c-1': { id: 'c-1', name: 'A', slug: 'a', status: 'ACTIVE' } },
  });
  const out = await service.setStatus(superAdmin, 'c-1', 'SUSPENDED');
  assert.equal(calls.updated.patch.status, 'SUSPENDED');
  assert.equal(out.status, 'SUSPENDED');
});

// --- delete guard -----------------------------------------------------------

test('remove refuses while the company still has users', async () => {
  const { service } = makeService({
    companies: { 'c-1': { id: 'c-1', name: 'A', slug: 'a', status: 'ACTIVE' } },
    userCounts: { 'c-1': 3 },
  });
  await assert.rejects(
    () => service.remove(superAdmin, 'c-1'),
    (err) => err instanceof BadRequestError && err.code === 'COMPANY_HAS_USERS'
  );
});

test('remove soft-deletes an empty company', async () => {
  const { service, calls } = makeService({
    companies: { 'c-1': { id: 'c-1', name: 'A', slug: 'a', status: 'ACTIVE' } },
    userCounts: { 'c-1': 0 },
  });
  await service.remove(superAdmin, 'c-1');
  assert.equal(calls.deleted, 'c-1');
});

// --- serializer -------------------------------------------------------------

test('toApiCompany whitelists fields and surfaces the user count', () => {
  const api = toApiCompany({
    id: 'c-1',
    name: 'A',
    slug: 'a',
    status: 'ACTIVE',
    deletedAt: null,
    _count: { users: 5 },
  });
  assert.deepEqual(Object.keys(api).sort(), ['createdAt', 'id', 'name', 'slug', 'status', 'updatedAt', 'userCount'].sort());
  assert.equal(api.userCount, 5);
});

// --- list -------------------------------------------------------------------

test('list returns the standard { data, pagination } envelope', async () => {
  const { service } = makeService({
    companies: { 'c-1': { id: 'c-1', name: 'A', slug: 'a', status: 'ACTIVE', _count: { users: 1 } } },
  });
  const res = await service.list(superAdmin, { page: 1, pageSize: 20 });
  assert.equal(res.data.length, 1);
  assert.equal(res.pagination.total, 1);
  assert.equal(res.pagination.totalPages, 1);
});

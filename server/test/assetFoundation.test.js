// ASC 3D Takeoff — Asset Foundation tests (Sprint 2, Task 12). node:test, no database.
//
// Covers the project-based asset model (Manufacturer required, project/category/type/condition
// optional), the reference-validation rules in AssetService, the API shaping, and the generic
// asset-lookup CRUD service (validation, duplicate guard, in-use protection, unknown kind).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createAssetSchema,
  updateAssetSchema,
} from '../src/validators/asset.dto.js';
import { AssetService, toApiAsset, toAssetData } from '../src/services/AssetService.js';
import { AssetLookupService } from '../src/services/AssetLookupService.js';
import { BadRequestError, ConflictError, NotFoundError } from '../src/lib/AppError.js';

const ctx = { companyId: 'co-1', userId: 'u-1', isScoped: true };
const UUID = '11111111-1111-4111-8111-111111111111';
const UUID2 = '22222222-2222-4222-8222-222222222222';

// --- DTO --------------------------------------------------------------------
test('createAssetSchema: name is required; manufacturer is optional (asset-from-measurement)', () => {
  assert.equal(createAssetSchema.safeParse({ manufacturerId: UUID }).success, false); // no name
  // Manufacturer is now OPTIONAL at the API layer so a measurement can become an asset without
  // one (Blueprint → Measurement → Asset). The manual Asset form still encourages it.
  assert.equal(createAssetSchema.safeParse({ name: 'Boiler' }).success, true);
  assert.equal(createAssetSchema.safeParse({ name: 'Boiler', manufacturerId: UUID }).success, true);
});

test('createAssetSchema accepts the building ontology + Blueprint→Measurement→Asset provenance', () => {
  const r = createAssetSchema.safeParse({
    name: 'Roof Membrane',
    buildingElementTypeId: UUID,
    buildingElementSubtypeId: UUID2,
    drawingId: UUID,
    sourceMeasurementClientId: 'meas-abc-123',
  });
  assert.equal(r.success, true);
  assert.equal(r.data.buildingElementTypeId, UUID);
  assert.equal(r.data.buildingElementSubtypeId, UUID2);
  assert.equal(r.data.sourceMeasurementClientId, 'meas-abc-123');
});

test('createAssetSchema: project/category/type/condition/building are optional', () => {
  const r = createAssetSchema.safeParse({
    name: 'Boiler',
    manufacturerId: UUID,
    projectId: UUID2,
    warrantyExpiry: '2030-01-01',
  });
  assert.equal(r.success, true);
  assert.ok(r.data.warrantyExpiry instanceof Date);
});

test('updateAssetSchema: partial, but rejects an empty body', () => {
  assert.equal(updateAssetSchema.safeParse({}).success, false);
  assert.equal(updateAssetSchema.safeParse({ name: 'New name' }).success, true);
});

// --- AssetService reference validation --------------------------------------
function assetServiceWith(overrides = {}) {
  const calls = { created: null };
  const repo = {
    async projectExists() { return overrides.projectExists ?? true; },
    async buildingExists() { return overrides.buildingExists ?? true; },
    async lookupExists(_c, model) {
      const map = overrides.lookups ?? {};
      return map[model] ?? true;
    },
    async create(_c, data) { calls.created = data; return { id: 'a-1', ...data }; },
    async getById() { return { id: 'a-1' }; },
    async update(_c, _id, data) { return { id: 'a-1', ...data }; },
  };
  return { service: new AssetService(repo), calls };
}

test('create: rejects an unusable manufacturer', async () => {
  const { service } = assetServiceWith({ lookups: { manufacturer: false } });
  await assert.rejects(
    () => service.create(ctx, { name: 'Boiler', manufacturerId: UUID }),
    (e) => e instanceof BadRequestError && e.code === 'INVALID_MANUFACTURER'
  );
});

test('create: rejects a project outside the tenant', async () => {
  const { service } = assetServiceWith({ projectExists: false });
  await assert.rejects(
    () => service.create(ctx, { name: 'Boiler', manufacturerId: UUID, projectId: UUID2 }),
    (e) => e instanceof BadRequestError && e.code === 'INVALID_PROJECT'
  );
});

test('create: maps DTO onto columns and stamps nothing it should not', async () => {
  const { service, calls } = assetServiceWith();
  await service.create(ctx, { name: 'Boiler', manufacturerId: UUID, projectId: UUID2, modelNumber: 'X1' });
  assert.equal(calls.created.manufacturerId, UUID);
  assert.equal(calls.created.projectId, UUID2);
  assert.equal(calls.created.modelNumber, 'X1');
});

test('toAssetData maps notes → description and passes new FK fields', () => {
  const data = toAssetData({
    name: 'B',
    manufacturerId: UUID,
    assetTypeId: UUID2,
    notes: 'hello',
    warrantyExpiry: new Date('2030-01-01'),
  });
  assert.equal(data.description, 'hello');
  assert.equal(data.assetTypeId, UUID2);
  assert.ok(data.warrantyExpiry instanceof Date);
});

test('toApiAsset surfaces manufacturer + project + type names', () => {
  const api = toApiAsset({
    id: 'a-1',
    name: 'Boiler',
    manufacturerId: UUID,
    manufacturerRef: { id: UUID, name: 'Acme' },
    project: { id: UUID2, name: 'Tower' },
    assetType: { id: 'x', name: 'HVAC', code: 'hvac' },
    description: 'notes here',
  });
  assert.equal(api.manufacturer.name, 'Acme');
  assert.equal(api.manufacturerName, 'Acme');
  assert.equal(api.project.name, 'Tower');
  assert.equal(api.assetType.name, 'HVAC');
  assert.equal(api.notes, 'notes here');
});

// --- AssetLookupService -----------------------------------------------------
function lookupServiceWith(overrides = {}) {
  const state = { rows: overrides.rows ?? [], deleted: [] };
  const repo = {
    async list() { return state.rows; },
    async findByKey(_c, _m, _k, value, excludeId) {
      return state.rows.find((r) => r.name === value && r.id !== excludeId) || null;
    },
    async create(_c, _m, data) { const row = { id: 'new', ...data }; state.rows.push(row); return row; },
    async update(_c, _m, id, data) {
      const row = state.rows.find((r) => r.id === id);
      return row ? { ...row, ...data } : null;
    },
    async delete() {
      if (overrides.deleteThrows) { const e = new Error('fk'); e.code = 'P2003'; throw e; }
      return overrides.deleteCount ?? 1;
    },
  };
  return new AssetLookupService(repo);
}

test('lookup create: rejects an unknown kind', async () => {
  const service = lookupServiceWith();
  await assert.rejects(
    () => service.create(ctx, 'widgets', { name: 'X' }),
    (e) => e instanceof NotFoundError
  );
});

test('lookup create (manufacturer): validates + persists', async () => {
  const service = lookupServiceWith();
  const row = await service.create(ctx, 'manufacturers', { name: 'Acme' });
  assert.equal(row.name, 'Acme');
  assert.equal(row.isGlobal, true); // fake row has no companyId
});

test('lookup create: duplicate name → 409', async () => {
  const service = lookupServiceWith({ rows: [{ id: 'x', name: 'Acme' }] });
  await assert.rejects(
    () => service.create(ctx, 'manufacturers', { name: 'Acme' }),
    (e) => e instanceof ConflictError && e.code === 'LOOKUP_DUPLICATE'
  );
});

test('lookup create (category): requires name + code', async () => {
  const service = lookupServiceWith();
  await assert.rejects(
    () => service.create(ctx, 'categories', { name: 'Roofing' }), // no code
    (e) => e instanceof BadRequestError
  );
  const ok = await service.create(ctx, 'categories', { name: 'Roofing', code: 'roof' });
  assert.equal(ok.code, 'roof');
});

test('lookup delete: in-use (P2003) → 409 conflict', async () => {
  const service = lookupServiceWith({ deleteThrows: true });
  await assert.rejects(
    () => service.remove(ctx, 'manufacturers', UUID),
    (e) => e instanceof ConflictError && e.code === 'LOOKUP_IN_USE'
  );
});

test('lookup delete: missing → 404', async () => {
  const service = lookupServiceWith({ deleteCount: 0 });
  await assert.rejects(
    () => service.remove(ctx, 'types', UUID),
    (e) => e instanceof NotFoundError
  );
});

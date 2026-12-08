// ASC 3D Takeoff — Building ontology (Category → Element Type → Subtype) on the shared pipeline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOOKUP_KINDS, LOOKUP_KIND_NAMES } from '../src/assetLookups/lookup.config.js';
import { AssetLookupService } from '../src/services/AssetLookupService.js';

test('all three ontology levels are registered lookup kinds', () => {
  for (const k of ['building-categories', 'building-elements', 'building-element-subtypes']) {
    assert.ok(LOOKUP_KIND_NAMES.includes(k), `${k} missing`);
  }
  assert.equal(LOOKUP_KINDS['building-categories'].model, 'buildingCategory');
  assert.equal(LOOKUP_KINDS['building-elements'].model, 'buildingElementType');
  assert.equal(LOOKUP_KINDS['building-element-subtypes'].model, 'buildingElementSubtype');
});

test('element type schema/serializer carries category, icon, displayOrder, active', () => {
  const cfg = LOOKUP_KINDS['building-elements'];
  const ok = cfg.createSchema.safeParse({
    name: 'Wall', code: 'wall', color: '#0ea5e9',
    buildingCategoryId: '11111111-1111-1111-1111-111111111111',
    icon: 'wall', displayOrder: 5, active: true,
  });
  assert.ok(ok.success);
  assert.equal(ok.data.displayOrder, 5);
  const api = cfg.toApi({
    id: 'i', companyId: null, name: 'Wall', code: 'wall', color: '#0ea5e9',
    buildingCategoryId: 'c1', icon: 'wall', parentClassification: 'Envelope',
    description: null, displayOrder: 5, active: true, createdAt: 'c', updatedAt: 'u',
  });
  assert.equal(api.buildingCategoryId, 'c1');
  assert.equal(api.displayOrder, 5);
  assert.equal(api.active, true);
  assert.equal(api.isGlobal, true);
});

test('subtype kind is parent-scoped and requires a parent element type', () => {
  const cfg = LOOKUP_KINDS['building-element-subtypes'];
  assert.equal(cfg.parentField, 'buildingElementTypeId');
  const missing = cfg.createSchema.safeParse({ name: 'Exterior', code: 'exterior' });
  assert.ok(!missing.success); // parent required
  const ok = cfg.createSchema.safeParse({
    buildingElementTypeId: '22222222-2222-2222-2222-222222222222',
    name: 'Exterior', code: 'exterior',
  });
  assert.ok(ok.success);
});

test('active accepts JSON booleans and the form string forms', () => {
  const cfg = LOOKUP_KINDS['building-categories'];
  assert.equal(cfg.createSchema.parse({ name: 'X', code: 'x', active: 'false' }).active, false);
  assert.equal(cfg.createSchema.parse({ name: 'Y', code: 'y', active: 'true' }).active, true);
  assert.equal(cfg.createSchema.parse({ name: 'Z', code: 'z' }).active, true); // default
});

test('service scopes subtype list + uniqueness to the parent element type', async () => {
  // Fake repo records the where/extraWhere the service passes down.
  const calls = { listWhere: null, uniqueWhere: null };
  const repo = {
    async list(_ctx, _model, { where }) {
      calls.listWhere = where;
      return [{ id: 's1', companyId: null, buildingElementTypeId: 'wall', name: 'Exterior', code: 'exterior', displayOrder: 1, active: true }];
    },
    async findByKey(_ctx, _model, _key, _val, _excl, extraWhere) {
      calls.uniqueWhere = extraWhere;
      return null; // no duplicate
    },
    async create(_ctx, _model, data) {
      return { id: 'new', ...data };
    },
  };
  const svc = new AssetLookupService(repo);
  const WALL = '33333333-3333-3333-3333-333333333333';

  await svc.list({}, 'building-element-subtypes', { parentId: WALL });
  assert.deepEqual(calls.listWhere, { buildingElementTypeId: WALL });

  await svc.create({}, 'building-element-subtypes', {
    buildingElementTypeId: WALL, name: 'Interior', code: 'interior',
  });
  assert.deepEqual(calls.uniqueWhere, { buildingElementTypeId: WALL });
});

// --- TASK 3: rename / unpublish a SHARED building element type ---------------
//
// The seeded ontology is global (companyId = NULL) and read-only to a tenant — editing it would
// rewrite every other company's vocabulary. A company records its own display name and published
// state against the SAME id instead, so nothing is copied and nothing that already references
// that element type breaks.

const GLOBAL_DOOR = { id: 'door-id', companyId: null, name: 'Door', code: 'door', color: '#64748b', active: true };
const OWN_GATE = { id: 'gate-id', companyId: 'co', name: 'Gate', code: 'gate', color: '#64748b', active: true };

// Fake repo backed by two in-memory tables, recording every write.
function overrideRepo({ rows = [GLOBAL_DOOR], overrides = [] } = {}) {
  const state = { rows, overrides, updated: null, upserted: null };
  return {
    state,
    async list(_ctx, model, { where = {} } = {}) {
      if (model === 'buildingElementTypeOverride') {
        const ids = where.buildingElementTypeId?.in;
        return state.overrides.filter((o) => !ids || ids.includes(o.buildingElementTypeId));
      }
      return state.rows;
    },
    async getById(_ctx, _model, id) {
      return state.rows.find((r) => r.id === id) || null;
    },
    async update(_ctx, _model, id, data) {
      state.updated = { id, data };
      return { ...state.rows.find((r) => r.id === id), ...data };
    },
    async upsert(_ctx, model, where, data) {
      state.upserted = { model, where, data };
      const row = { companyId: 'co', ...where, ...data };
      state.overrides = [...state.overrides.filter((o) => o.buildingElementTypeId !== where.buildingElementTypeId), row];
      return row;
    },
    async findByKey() {
      return null;
    },
  };
}

const scoped = { isScoped: true, companyId: 'co' };
const unscoped = { isScoped: false, companyId: null };

test('renaming a shared element type writes an override, never the shared row', async () => {
  const repo = overrideRepo();
  const svc = new AssetLookupService(repo);

  const row = await svc.update(scoped, 'building-elements', 'door-id', { name: 'Exterior Door' });

  assert.equal(repo.state.updated, null, 'the shared row must not be written');
  assert.deepEqual(repo.state.upserted, {
    model: 'buildingElementTypeOverride',
    where: { buildingElementTypeId: 'door-id' },
    data: { name: 'Exterior Door' },
  });
  // The ID is unchanged — this is what keeps existing measurements/assets resolving.
  assert.equal(row.id, 'door-id');
  assert.equal(row.name, 'Exterior Door');
  assert.equal(row.isOverridden, true);
});

test('unpublishing a shared element type is an override too — the row still exists', async () => {
  const repo = overrideRepo();
  const svc = new AssetLookupService(repo);

  const row = await svc.update(scoped, 'building-elements', 'door-id', { active: false });

  assert.deepEqual(repo.state.upserted.data, { active: false });
  assert.equal(row.active, false);
  assert.equal(repo.state.rows[0].active, true, 'the shared row keeps its own state');
});

test('a shared element type may only be renamed or unpublished — not rewritten', async () => {
  const svc = new AssetLookupService(overrideRepo());
  await assert.rejects(
    () => svc.update(scoped, 'building-elements', 'door-id', { color: '#ef4444' }),
    (err) => err.code === 'LOOKUP_GLOBAL_READONLY' && err.status === 400
  );
});

test('a shared element type cannot be deleted — the error points at unpublishing', async () => {
  const svc = new AssetLookupService(overrideRepo());
  await assert.rejects(
    () => svc.remove(scoped, 'building-elements', 'door-id'),
    (err) => err.code === 'LOOKUP_GLOBAL_READONLY' && /[Uu]npublish/.test(err.message)
  );
});

test('overrides are merged into the list, and only for the company that made them', async () => {
  const repo = overrideRepo({
    overrides: [{ companyId: 'co', buildingElementTypeId: 'door-id', name: 'Exterior Door', active: false }],
  });
  const svc = new AssetLookupService(repo);

  const { data } = await svc.list(scoped, 'building-elements');
  assert.equal(data[0].name, 'Exterior Door');
  assert.equal(data[0].active, false);
  assert.equal(data[0].isOverridden, true);
  assert.equal(data[0].id, 'door-id');

  // A super admin acting globally manages the shared rows themselves — no company's private
  // rename may be shown as if it were the platform value.
  const global = await svc.list(unscoped, 'building-elements');
  assert.equal(global.data[0].name, 'Door');
  assert.equal(global.data[0].active, true);
  assert.equal(global.data[0].isOverridden, undefined);
});

test('a null override field means "inherit" — it never blanks the shared value', async () => {
  const repo = overrideRepo({
    overrides: [{ companyId: 'co', buildingElementTypeId: 'door-id', name: null, active: false }],
  });
  const { data } = await new AssetLookupService(repo).list(scoped, 'building-elements');
  assert.equal(data[0].name, 'Door');
  assert.equal(data[0].active, false);
});

test("a company's OWN element type is still edited directly, with no override", async () => {
  const repo = overrideRepo({ rows: [OWN_GATE] });
  const svc = new AssetLookupService(repo);

  const row = await svc.update(scoped, 'building-elements', 'gate-id', { name: 'Side Gate' });

  assert.equal(repo.state.upserted, null, 'own rows are not overridden, they are updated');
  assert.deepEqual(repo.state.updated, { id: 'gate-id', data: { name: 'Side Gate' } });
  assert.equal(row.name, 'Side Gate');
});

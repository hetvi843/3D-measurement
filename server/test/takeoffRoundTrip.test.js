// ASC 3D Takeoff — TakeoffService decompose ↔ reconstruct round-trip.
//
// The persistence layer splits a free-form client room into relational rows (room +
// measurements by scope + openings by kind) on save, and rebuilds the exact client object
// on load. This test exercises that transform with an in-memory fake repository (no DB), so
// a regression in the split/rebuild is caught fast.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TakeoffService } from '../src/services/TakeoffService.js';

const DRAWING_ID = '11111111-1111-1111-1111-111111111111';

function makeFakes() {
  let rooms = [];
  let materials = [];
  const repo = {
    // Per-drawing isolation: writes are scoped to a drawingId.
    async getDrawing(_ctx, _projectId, drawingId) {
      return drawingId === DRAWING_ID ? { id: DRAWING_ID } : null;
    },
    async replaceRooms(_ctx, _projectId, _drawingId, entries) {
      // Rebuild rows the way a Prisma `include` would return them.
      rooms = entries.map((e) => ({
        clientId: e.room.clientId,
        name: e.room.name,
        floorPageId: e.room.floorPageId,
        elevationPageId: e.room.elevationPageId,
        floorArea: e.room.floorArea,
        wallArea: e.room.wallArea,
        wallHeight: e.room.wallHeight,
        data: e.room.data,
        measurements: e.measurements.map((m) => ({ scope: m.scope, geometry: m.geometry })),
        openings: e.openings.map((o) => ({ kind: o.kind, data: o.data })),
      }));
      return true;
    },
    async replaceMaterials(_ctx, _projectId, _drawingId, rows) {
      materials = rows.map((m) => ({ clientId: m.clientId, name: m.name, type: m.type, data: m.data }));
      return true;
    },
    async getDocument() {
      return { drawings: [{ id: DRAWING_ID, pages: [] }], activeDrawingId: DRAWING_ID, rooms, materials, scene: null };
    },
  };
  const projects = { async getById() { return { id: 'p1', name: 'P' }; } };
  return { repo, projects };
}

test('room round-trips through decompose/reconstruct exactly', async () => {
  const { repo, projects } = makeFakes();
  const svc = new TakeoffService(repo, projects);

  const room = {
    id: 'r1',
    name: 'Main Bathroom',
    floorPageId: 'page-1',
    elevationPageId: 'page-2',
    floorArea: 12.5,
    wallArea: 30,
    wallHeight: 2.4,
    tileSettings: { tileWidth: 600, layout: 'stacked' },
    calibration: { floor: { mmPerPixel: 1.2 }, elevation: null },
    measurements: {
      floor: [{
        id: 'm1', type: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], isRoomBoundary: true,
        // Named / categorised measurement metadata (Priorities 2/3/4/7) rides the JSONB
        // passthrough — no schema change — and must round-trip byte-for-byte.
        name: 'Unit 104 Balcony', categoryId: 'balcony', color: '#3b82f6',
        objectType: 'Wall', notes: 'north face', height: 3.1,
        createdAt: '2026-07-09T00:00:00.000Z', updatedAt: '2026-07-09T01:00:00.000Z',
      }],
      walls: [{ id: 'm2', type: 'polygon', points: [{ x: 0, y: 0 }], hiddenWalls: [1] }],
    },
    wallPaints: [{ id: 'wp1', color: '#ef4444', x: 0.1, wallSide: 'outer' }],
    wallWindows: [{ id: 'ww1', width: 0.2, x: 0.3 }],
  };

  await svc.saveRooms({}, 'p1', { drawingId: DRAWING_ID, rooms: [room] });
  const doc = await svc.getDocument({}, 'p1');

  assert.equal(doc.rooms.length, 1);
  const r = doc.rooms[0];
  assert.equal(r.id, 'r1');
  assert.equal(r.name, 'Main Bathroom');
  assert.equal(r.floorPageId, 'page-1');
  assert.equal(r.elevationPageId, 'page-2');
  assert.equal(r.floorArea, 12.5);
  assert.equal(r.wallArea, 30);
  assert.equal(r.wallHeight, 2.4);
  assert.deepEqual(r.tileSettings, { tileWidth: 600, layout: 'stacked' });
  assert.deepEqual(r.calibration, { floor: { mmPerPixel: 1.2 }, elevation: null });
  assert.equal(r.measurements.floor.length, 1);
  assert.equal(r.measurements.floor[0].id, 'm1');
  assert.equal(r.measurements.floor[0].isRoomBoundary, true);
  // Named / categorised measurement metadata survives the round-trip.
  assert.equal(r.measurements.floor[0].name, 'Unit 104 Balcony');
  assert.equal(r.measurements.floor[0].categoryId, 'balcony');
  assert.equal(r.measurements.floor[0].color, '#3b82f6');
  assert.equal(r.measurements.floor[0].objectType, 'Wall');
  assert.equal(r.measurements.floor[0].notes, 'north face');
  assert.equal(r.measurements.floor[0].height, 3.1);
  assert.equal(r.measurements.floor[0].createdAt, '2026-07-09T00:00:00.000Z');
  assert.equal(r.measurements.walls.length, 1);
  assert.equal(r.measurements.walls[0].id, 'm2');
  assert.deepEqual(r.measurements.walls[0].hiddenWalls, [1]);
  assert.equal(r.wallPaints.length, 1);
  assert.equal(r.wallPaints[0].id, 'wp1');
  assert.equal(r.wallWindows[0].id, 'ww1');
  assert.deepEqual(r.wallTiles, []);
  assert.deepEqual(r.wallProducts, []);
});

test('empty spaces persist — no measurement, calibration or area required', async () => {
  // Priority 1 guarantee: creating a Space persists it immediately and it survives a reload
  // even with no polygon, no measurement, no calibration and zero area. Only-measured spaces
  // must NEVER be the only survivors.
  const { repo, projects } = makeFakes();
  const svc = new TakeoffService(repo, projects);

  const emptyA = {
    id: 'empty-a',
    name: 'Unit 101 Balcony',
    floorPageId: 'page-1',
    floorArea: 0,
    wallArea: 0,
    measurements: { floor: [], walls: [] },
    calibration: { floor: null, elevation: null },
  };
  const emptyB = { id: 'empty-b', name: 'Hallway East', floorPageId: 'page-1' };
  const measured = {
    id: 'measured-c',
    name: 'Roof Section A',
    floorPageId: 'page-1',
    floorArea: 42,
    measurements: {
      floor: [{ id: 'm1', type: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }],
      walls: [],
    },
    calibration: { floor: { mmPerPixel: 1 }, elevation: null },
  };

  await svc.saveRooms({}, 'p1', { drawingId: DRAWING_ID, rooms: [emptyA, emptyB, measured] });
  const doc = await svc.getDocument({}, 'p1');

  // All three spaces survive — including the two with no measurement at all.
  assert.equal(doc.rooms.length, 3);
  const byId = Object.fromEntries(doc.rooms.map((r) => [r.id, r]));
  assert.ok(byId['empty-a'], 'empty space A must survive');
  assert.ok(byId['empty-b'], 'empty space B (no measurements key at all) must survive');
  assert.ok(byId['measured-c'], 'measured space C survives');
  assert.equal(byId['empty-a'].name, 'Unit 101 Balcony');
  assert.deepEqual(byId['empty-a'].measurements, { floor: [], walls: [] });
  assert.deepEqual(byId['empty-b'].measurements, { floor: [], walls: [] });
  assert.equal(byId['empty-b'].name, 'Hallway East');
});

test('materials round-trip preserves product fields', async () => {
  const { repo, projects } = makeFakes();
  const svc = new TakeoffService(repo, projects);

  const product = { id: 'prod1', name: 'Oak Door', type: 'door', color: '#8b5a2b', width: 0.9, height: 2.1 };
  await svc.saveMaterials({}, 'p1', { drawingId: DRAWING_ID, materials: [product] });
  const doc = await svc.getDocument({}, 'p1');

  assert.equal(doc.materials.length, 1);
  assert.deepEqual(doc.materials[0], product);
});

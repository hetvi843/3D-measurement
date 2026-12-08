// ASC 3D Takeoff — TakeoffService drawing management (create / rename / serialize).
//
// Covers the drawing-level behavior added for Drawing Management: createDrawing forwards the
// original file size, the API serializer exposes fileSize/pageCount/dates, and updateDrawing
// renames an existing drawing (404 when it doesn't exist). Uses an in-memory fake repository
// so the rules are exercised without a database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TakeoffService } from '../src/services/TakeoffService.js';

function makeFakes(initialDrawings = []) {
  const drawings = [...initialDrawings];
  const repo = {
    // Building layer: the service resolves a building before creating a drawing.
    async firstBuildingId() {
      return 'b1';
    },
    async getBuildingInProject(_ctx, _projectId, buildingId) {
      return buildingId; // valid in-project building
    },
    async createDrawing(_ctx, projectId, data) {
      const row = {
        id: `d${drawings.length + 1}`,
        projectId,
        buildingId: data.buildingId ?? null,
        building: data.buildingId ? { id: data.buildingId, name: 'Main Building' } : null,
        name: data.name,
        originalFileName: data.originalFileName ?? null,
        fileSize: data.fileSize ?? null,
        pageCount: 0,
        createdAt: new Date('2026-06-30T00:00:00Z'),
        updatedAt: new Date('2026-06-30T00:00:00Z'),
        pages: [],
      };
      drawings.push(row);
      return row;
    },
    async updateDrawing(_ctx, _projectId, drawingId, data) {
      const row = drawings.find((d) => d.id === drawingId);
      if (!row) return null;
      Object.assign(row, data, { updatedAt: new Date('2026-06-30T01:00:00Z') });
      return row;
    },
  };
  const projects = { async getById() { return { id: 'p1', name: 'P' }; } };
  return { repo, projects, drawings };
}

test('createDrawing forwards fileSize and serializes drawing fields', async () => {
  const { repo, projects } = makeFakes();
  const svc = new TakeoffService(repo, projects);

  const drawing = await svc.createDrawing({}, 'p1', {
    name: 'Level 1.pdf',
    originalFileName: 'Level 1.pdf',
    fileSize: 204_800,
  });

  assert.equal(drawing.name, 'Level 1.pdf');
  assert.equal(drawing.fileSize, 204_800);
  assert.equal(drawing.pageCount, 0);
  // Building layer: a new drawing defaults to the project's Main Building.
  assert.equal(drawing.buildingId, 'b1');
  assert.equal(drawing.building.name, 'Main Building');
  assert.ok(drawing.createdAt instanceof Date);
  assert.ok(drawing.updatedAt instanceof Date);
  assert.deepEqual(drawing.pages, []);
});

test('createDrawing defaults fileSize to null when omitted', async () => {
  const { repo, projects } = makeFakes();
  const svc = new TakeoffService(repo, projects);

  const drawing = await svc.createDrawing({}, 'p1', { name: 'No size' });
  assert.equal(drawing.fileSize, null);
});

test('updateDrawing renames an existing drawing', async () => {
  const { repo, projects } = makeFakes([
    { id: 'd1', name: 'Old', fileSize: 100, pageCount: 2, createdAt: new Date(), updatedAt: new Date(), pages: [] },
  ]);
  const svc = new TakeoffService(repo, projects);

  const updated = await svc.updateDrawing({}, 'p1', 'd1', { name: 'New Name' });
  assert.equal(updated.name, 'New Name');
  assert.equal(updated.fileSize, 100); // unchanged fields preserved
});

test('updateDrawing throws NotFound for an unknown drawing', async () => {
  const { repo, projects } = makeFakes();
  const svc = new TakeoffService(repo, projects);

  await assert.rejects(
    () => svc.updateDrawing({}, 'p1', 'missing', { name: 'X' }),
    /Drawing not found/
  );
});

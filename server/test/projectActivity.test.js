// ASC 3D Takeoff — project activity timeline tests (node:test).
//
// Guards the pure event-builder that derives the "Recent Activity" feed from live-entity
// timestamps: correct typing, newest-first ordering, the "still uploading" de-dup window,
// and skipping of rows without a usable timestamp. No database required.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildActivityEvents } from '../src/services/ProjectService.js';

const project = { id: 'p1', name: 'Tower A', createdAt: '2026-01-01T00:00:00.000Z' };

test('emits a project_created event from the project row', () => {
  const events = buildActivityEvents(project, {});
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'project_created');
  assert.equal(events[0].description, 'Tower A');
});

test('orders all events newest-first', () => {
  const events = buildActivityEvents(project, {
    rooms: [{ id: 'r1', name: 'Lobby', createdAt: '2026-03-01T00:00:00.000Z' }],
    drawings: [
      {
        id: 'd1',
        name: 'Level 1',
        pageCount: 2,
        createdAt: '2026-02-01T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:30.000Z', // within the upload window → no update event
      },
    ],
  });
  const types = events.map((e) => e.type);
  assert.deepEqual(types, ['room_created', 'drawing_uploaded', 'project_created']);
});

test('a drawing updated well after upload earns its own event', () => {
  const events = buildActivityEvents(project, {
    drawings: [
      {
        id: 'd1',
        name: 'Level 1',
        pageCount: 1,
        createdAt: '2026-02-01T00:00:00.000Z',
        updatedAt: '2026-02-05T00:00:00.000Z', // days later → real update
      },
    ],
  });
  const types = events.map((e) => e.type);
  assert.ok(types.includes('drawing_updated'));
  assert.ok(types.includes('drawing_uploaded'));
});

test('skips rows with a missing/invalid timestamp', () => {
  const events = buildActivityEvents(null, {
    rooms: [
      { id: 'r1', name: 'Good', createdAt: '2026-03-01T00:00:00.000Z' },
      { id: 'r2', name: 'No date', createdAt: null },
    ],
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].description, 'Good');
});

test('labels a brand-new reserve fund plan as created, an edited one as updated', () => {
  const events = buildActivityEvents(null, {
    reservePlans: [
      { id: 'rf1', name: 'New', createdAt: '2026-04-01T00:00:00.000Z', updatedAt: '2026-04-01T00:00:00.000Z' },
      { id: 'rf2', name: 'Edited', createdAt: '2026-04-01T00:00:00.000Z', updatedAt: '2026-04-02T00:00:00.000Z' },
    ],
  });
  const byName = Object.fromEntries(events.map((e) => [e.description, e.title]));
  assert.equal(byName.New, 'Reserve Fund created');
  assert.equal(byName.Edited, 'Reserve Fund updated');
});

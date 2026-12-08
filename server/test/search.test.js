// ASC 3D Takeoff — Global Search tests (node:test).
//
// Covers the search query DTO (a non-blank, length-capped term is required) and the
// SearchService result shaping (raw rows → grouped, navigable items) without a database.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { searchQuerySchema } from '../src/validators/search.dto.js';
import { SearchService } from '../src/services/SearchService.js';

test('search DTO trims and accepts a real term', () => {
  const out = searchQuerySchema.parse({ q: '  roof  ' });
  assert.equal(out.q, 'roof');
});

test('search DTO rejects a blank term', () => {
  assert.equal(searchQuerySchema.safeParse({ q: '   ' }).success, false);
  assert.equal(searchQuerySchema.safeParse({}).success, false);
});

test('search DTO rejects an over-long term', () => {
  assert.equal(searchQuerySchema.safeParse({ q: 'x'.repeat(256) }).success, false);
});

test('service groups rows and builds navigable routes', async () => {
  const stubRepo = {
    async search() {
      return {
        projects: [{ id: 'p1', name: 'Tower A', status: 'ACTIVE' }],
        drawings: [{ id: 'd1', name: 'Level 1', projectId: 'p9', pageCount: 1 }],
        buildings: [{ id: 'b1', name: 'Roof Unit', code: 'RU-1', city: 'Toronto' }],
        assets: [{ id: 'a1', name: 'Pump', manufacturer: 'Grundfos', status: 'NEEDS_REPAIR' }],
        assessments: [{ id: 's1', title: 'Roof Inspection', assessmentYear: 2026, status: 'DRAFT' }],
      };
    },
  };
  const svc = new SearchService(stubRepo);
  const out = await svc.search({}, 'x');

  assert.equal(out.projects[0].to, '/projects/p1');
  // A drawing routes to its OWNING project's detail page, not its own id.
  assert.equal(out.drawings[0].to, '/projects/p9');
  assert.equal(out.drawings[0].subtitle, '1 page');
  assert.equal(out.buildings[0].to, '/buildings/b1');
  assert.equal(out.buildings[0].subtitle, 'RU-1 · Toronto');
  assert.equal(out.assets[0].to, '/assets/a1');
  assert.equal(out.assets[0].subtitle, 'Grundfos · Needs repair');
  assert.equal(out.assessments[0].to, '/assessments/s1');
});

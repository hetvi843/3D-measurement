// ASC 3D Takeoff — uid() collision-freeness (Priority 1 hardening).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uid } from '../src/utils/uid.js';

test('uid() returns unique ids even when called in a tight loop', () => {
  const seen = new Set();
  for (let i = 0; i < 10_000; i++) {
    const id = uid();
    assert.equal(typeof id, 'string');
    assert.ok(id.length > 0);
    assert.ok(!seen.has(id), `duplicate id generated: ${id}`);
    seen.add(id);
  }
});

// ASC 3D Takeoff — the save indicator must never claim work is saved when it is not.
//
// Regression cover for the production data loss of 2026-09-02: a blueprint upload was rejected
// (413 at the proxy), so the project had NO drawing — and because rooms/materials/scene are
// drawing-scoped, autosave skipped every one of them while reporting a state the indicator
// renders as "nothing is wrong". The user measured for a session and lost all of it on refresh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBlockedByMissingDrawing } from '../src/utils/saveScope.js';

test('an empty project with no drawing is not an error state', () => {
  assert.equal(isBlockedByMissingDrawing(null, []), false);
  // Page metadata is keyed by clientId and saves without a drawing context.
  assert.equal(isBlockedByMissingDrawing(null, ['pages']), false);
});

test('measurements dirty with no drawing to save them to is an error state', () => {
  assert.equal(isBlockedByMissingDrawing(null, ['rooms']), true);
  assert.equal(isBlockedByMissingDrawing(null, ['pages', 'rooms']), true);
  assert.equal(isBlockedByMissingDrawing(null, ['materials']), true);
  assert.equal(isBlockedByMissingDrawing(null, ['scene']), true);
});

test('with an active drawing nothing is blocked — normal saving is unchanged', () => {
  assert.equal(isBlockedByMissingDrawing('drawing-1', ['rooms', 'scene']), false);
  assert.equal(isBlockedByMissingDrawing('drawing-1', []), false);
});

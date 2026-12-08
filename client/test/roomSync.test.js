// The Inspector bug, as a test.
//
// Reproduces the exact loop that closed the panel: the canvas writes a measurement into the
// store, the store hands back a NEW room object, and the canvas' adoption effect used to treat
// that as an external change and reset itself (clearing the selection, and with it the
// Inspector). The reconciliation rule in utils/roomSync must call that an echo, not a change.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  roomView,
  shouldAdoptRoomState,
  adoptionResetsHistory,
  measurementsKey,
  calibrationKey,
  NOTHING_WRITTEN,
} from '../src/utils/roomSync.js';

// A minimal stand-in for the Zustand store's updateRoom: it REPLACES the room object (and the
// rooms array), which is what made `rooms.find(...)` return a new identity every time.
function makeStore(room) {
  let rooms = [room];
  return {
    get activeRoom() {
      return rooms.find((r) => r.id === 'room-1');
    },
    updateRoom(id, patch) {
      rooms = rooms.map((r) => (r.id === id ? { ...r, ...patch } : r));
    },
  };
}

const baseRoom = () => ({
  id: 'room-1',
  measurements: { floor: [{ id: 'm1', name: '' }], walls: [] },
  calibration: { floor: { mmPerPixel: 10 } },
});

test('the canvas own write is an echo, not an external change', () => {
  const store = makeStore(baseRoom());
  const lastWritten = { ...NOTHING_WRITTEN };

  // 1. First load: the store's state is genuinely new to the canvas — adopt it.
  let stored = roomView(store.activeRoom, 'floor');
  assert.equal(shouldAdoptRoomState(stored, lastWritten), true);
  lastWritten.measurements = stored.measurements;
  lastWritten.calibration = stored.calibration;

  // 2. The user types one character into the Inspector's Name field. The canvas builds the new
  //    array, commits it, and records what it committed.
  const typed = [{ id: 'm1', name: 'K' }];
  lastWritten.measurements = typed;
  store.updateRoom('room-1', {
    measurements: { ...store.activeRoom.measurements, [measurementsKey('floor')]: typed },
  });

  // 3. The store now returns a NEW room object. Before the fix, this alone re-ran the effect and
  //    reset selectedMeasurementId to null, unmounting the Inspector. It must now read as an echo.
  const roomAfter = store.activeRoom;
  assert.notEqual(roomAfter, baseRoom(), 'the store really did hand back a new object');
  stored = roomView(roomAfter, 'floor');
  assert.equal(
    shouldAdoptRoomState(stored, lastWritten),
    false,
    'the canvas must not adopt (and reset for) its own write'
  );
});

test('a server restore IS adopted', () => {
  const store = makeStore(baseRoom());
  const lastWritten = { measurements: store.activeRoom.measurements.floor, calibration: store.activeRoom.calibration.floor };

  // useTakeoffSync restores the drawing: different arrays, from the server.
  store.updateRoom('room-1', { measurements: { floor: [{ id: 'm9' }], walls: [] } });

  const stored = roomView(store.activeRoom, 'floor');
  assert.equal(shouldAdoptRoomState(stored, lastWritten), true);
  assert.equal(adoptionResetsHistory(stored, lastWritten), true, 'measurements changed → history resets');
});

test('a calibration-only change is adopted without discarding the undo history', () => {
  const store = makeStore(baseRoom());
  const lastWritten = {
    measurements: store.activeRoom.measurements.floor,
    calibration: store.activeRoom.calibration.floor,
  };

  store.updateRoom('room-1', {
    calibration: { ...store.activeRoom.calibration, [calibrationKey('floor')]: { mmPerPixel: 5 } },
  });

  const stored = roomView(store.activeRoom, 'floor');
  assert.equal(shouldAdoptRoomState(stored, lastWritten), true);
  assert.equal(
    adoptionResetsHistory(stored, lastWritten),
    false,
    'recalibration must stay undoable — the measurements did not change'
  );
});

test('the elevation view reads and writes the SAME key (walls)', () => {
  // The old canvas wrote measurements under `[viewMode]` ("elevation") but read them back from
  // `.walls`, and the server only persists floor|walls — so anything drawn on the elevation view
  // was silently lost on the next view switch. Writer and reader now agree.
  assert.equal(measurementsKey('elevation'), 'walls');
  assert.equal(measurementsKey('wall'), 'walls');
  assert.equal(measurementsKey('floor'), 'floor');

  const room = { measurements: { floor: [], walls: [{ id: 'w1' }] }, calibration: { elevation: { mmPerPixel: 2 } } };
  assert.deepEqual(roomView(room, 'elevation').measurements, [{ id: 'w1' }]);
  assert.deepEqual(roomView(room, 'elevation').calibration, { mmPerPixel: 2 });
});

test('no active room means nothing to adopt', () => {
  assert.equal(shouldAdoptRoomState(roomView(undefined, 'floor'), NOTHING_WRITTEN), false);
});

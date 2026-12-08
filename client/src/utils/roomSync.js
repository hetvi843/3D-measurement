// ASC 3D Takeoff — reconciling the canvas' local state with the store's room state.
//
// WHY THIS FILE EXISTS (the Inspector bug, root-caused):
//
// MeasurementCanvas keeps the page's measurements in local React state (it has to: drawing,
// dragging and undo all need synchronous, high-frequency updates), and mirrors every change
// into the Zustand store, which is what the takeoff autosave persists.
//
// It also has to read the other way: when a room is opened, when the view switches floor↔wall,
// and when useTakeoffSync restores a drawing from the server, the store is the source of truth
// and the canvas must adopt it.
//
// The old code did the second half with an effect keyed on `activeRoom` — the object returned by
// `rooms.find(r => r.id === activeRoomId)`. That object has a NEW IDENTITY after every store
// write, including the canvas' own. So the loop was:
//
//     type "K" in the Inspector's Name field
//       → updateMeasurementFields → saveMeasurements → updateRoom
//       → store replaces `rooms`
//       → `activeRoom` is a new object
//       → the effect re-runs and RESETS the canvas: setSelectedMeasurementId(null), and a fresh
//         one-entry undo history
//       → selectedMeasurement becomes undefined → <Inspector measurement={undefined}/> → null
//
// The panel didn't "close". It was unmounted by a state reset that fired on the component's own
// save. (The same reset also silently discarded the undo history on every keystroke.)
//
// The fix is to be able to tell OUR OWN write echoing back through the store from a genuinely
// external change. The canvas records the exact array/object references it last committed; an
// echo is reference-identical to those, and is ignored. Anything else — a server restore, a
// room switch, another component's write — is adopted.
//
// This is kept as a pure module so the reconciliation rule is unit-testable without a DOM.

/** The slice of a room that a given view owns. Returns stable references straight from the store. */
export function roomView(room, viewMode) {
  if (!room) return null;
  const isFloor = viewMode === 'floor';
  return {
    measurements: isFloor ? room.measurements?.floor : room.measurements?.walls,
    calibration: isFloor ? room.calibration?.floor : room.calibration?.elevation,
  };
}

/** The key under which a view's measurements live on `room.measurements`. */
export const measurementsKey = (viewMode) => (viewMode === 'floor' ? 'floor' : 'walls');

/** The key under which a view's calibration lives on `room.calibration`. */
export const calibrationKey = (viewMode) => (viewMode === 'floor' ? 'floor' : 'elevation');

/** Nothing has been committed yet — every store value therefore reads as "external". */
export const NOTHING_WRITTEN = { measurements: null, calibration: null };

/**
 * Should the canvas adopt the store's state for this room+view?
 *
 * TRUE only for a change the canvas did not make: an initial load, a room/view switch, or the
 * takeoff sync restoring the drawing from the server. FALSE for the canvas' own write coming
 * back around, which is what used to nuke the selection (and the Inspector with it).
 *
 * @param {{measurements, calibration}|null} stored     what the store holds now (from roomView)
 * @param {{measurements, calibration}} lastWritten     what the canvas last committed
 */
export function shouldAdoptRoomState(stored, lastWritten = NOTHING_WRITTEN) {
  if (!stored) return false; // no active room — nothing to adopt
  return (
    stored.measurements !== lastWritten.measurements || stored.calibration !== lastWritten.calibration
  );
}

/**
 * Does an adoption need to reset the undo history?
 *
 * Only when the MEASUREMENTS changed underneath us. A calibration-only change (the user just
 * calibrated this view) leaves every measurement intact, and blowing away the history for it
 * would make the recalibration un-undoable — the very thing the history exists to allow.
 */
export function adoptionResetsHistory(stored, lastWritten = NOTHING_WRITTEN) {
  return Boolean(stored) && stored.measurements !== lastWritten.measurements;
}

export default { roomView, shouldAdoptRoomState, adoptionResetsHistory, NOTHING_WRITTEN };

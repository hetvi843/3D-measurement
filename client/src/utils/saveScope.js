// ASC 3D Takeoff — what the takeoff autosave can and cannot persist right now.
//
// Every measurement belongs to a drawing (per-drawing isolation), so the rooms / materials /
// scene writes all require a drawingId; only page metadata is keyed by clientId and saves
// without one. The sync layer therefore SKIPS the drawing-scoped sections whenever no drawing
// is open — which is harmless on a project that has none yet, and a silent catastrophe once the
// user is actually measuring (their work has nowhere to be written). This tells the two apart.

/** Sections the server will only accept together with an active drawing. */
export const DRAWING_SCOPED_SECTIONS = ['rooms', 'materials', 'scene'];

/**
 * Is there dirty work that CANNOT be persisted because no drawing is open?
 *
 * @param {string|null} drawingId      the active drawing, if any
 * @param {string[]} dirtySections     section keys still differing from the last saved snapshot
 * @returns {boolean} true when unsaved work is stuck — the save indicator must show an error
 */
export function isBlockedByMissingDrawing(drawingId, dirtySections) {
  return !drawingId && dirtySections.some((k) => DRAWING_SCOPED_SECTIONS.includes(k));
}

export default isBlockedByMissingDrawing;

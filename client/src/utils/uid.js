// ASC 3D Takeoff — collision-free client id generator.
//
// Rooms/spaces and measurements previously used `Date.now().toString()` for their client id.
// Two entities created within the same millisecond (rapid clicks, auto-detect creating many
// polygons at once, duplicate) would share an id — which then collides through the whole
// save/restore pipeline (updateRoom/deleteRoom operate by id; the server keys rooms by
// `clientId`), silently corrupting or dropping data. A UUID is unique per call.
export function uid() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through to the timestamp+random fallback */
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export default uid;

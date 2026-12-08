// ASC 3D Takeoff — which Spaces get a printed page, and what goes on it (pure).
//
// The selection half of the per-Space PDF export (TASK 1), kept out of the renderer so the rule
// "a Space's page shows that Space's measurements and no other's" is a plain function.
//
// A measurement belongs to exactly one Space (it is stored under that room), so isolation is
// structural — there is no filtering by proximity or by page, and two Spaces sharing a blueprint
// can never bleed into each other's page.

import { isAreaBoundary, isLengthMeasurement } from './measurementKind.js';

/**
 * The measurements printed for a Space: its area boundaries and its wall runs, on the floor view.
 *
 * The same rule the detailed export uses, so a Space's page and its spreadsheet rows describe
 * one set of objects. Exclusions, tile markers, products and paint overlays are not standalone
 * quantities and are accounted for elsewhere. Degenerate geometry (fewer than two points) is
 * dropped — there is nothing to draw.
 */
export function spaceMeasurements(room) {
  const floor = (room?.measurements && room.measurements.floor) || [];
  return floor.filter(
    (m) => Array.isArray(m.points) && m.points.length >= 2 && (isAreaBoundary(m) || isLengthMeasurement(m))
  );
}

/**
 * The Spaces worth printing, each paired with its blueprint page.
 *
 * A Space with no measurements has nothing to show, so it gets no page. A Space whose blueprint
 * page is missing still gets one: the page says so rather than silently dropping the Space.
 */
export function printableSpaces(rooms, pdfPages) {
  const pages = pdfPages || [];
  return (rooms || [])
    .map((room) => ({
      room,
      page: pages.find((p) => p.id === room?.floorPageId) || null,
      measurements: spaceMeasurements(room),
    }))
    .filter((s) => s.measurements.length > 0);
}

export default printableSpaces;

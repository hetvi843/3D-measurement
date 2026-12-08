// ASC 3D Takeoff — shared measurement statistics (Sprint 2, Tasks 2/3).
//
// Single source of truth for the per-room / per-project figures shown in the sidebar AND the
// Export page. Both derive from the SAME persisted geometry + calibration here, so the export
// can never drift from what the user sees while measuring — a recalibration, polygon edit or
// exclusion change flows into both the moment the store updates. No cached export values.

// Explicit .js extensions: Vite resolves either form, but Node's ESM loader (which runs the
// test suite) requires them — this module is unit-tested directly.
import { calculateArea } from './calculations.js';
import { polygonPerimeterM, pathLengthM } from './geometry.js';
import { isAreaBoundary, isLengthMeasurement } from './measurementKind.js';

// Compute area/perimeter/length figures for one room's FLOOR measurements straight from
// geometry. Returns metres/m² values (the store's internal units); callers convert for display.
export function computeRoomStats(room) {
  const cal = room?.calibration?.floor;
  const meterPerPixel = cal && cal.mmPerPixel ? cal.mmPerPixel / 1000 : null;
  const measurements = (room && room.measurements && room.measurements.floor) || [];

  const areaOf = (m) =>
    meterPerPixel && m.type === 'polygon' ? calculateArea(m.points, meterPerPixel) : 0;
  const perimeterOf = (m) =>
    meterPerPixel && m.type === 'polygon' ? polygonPerimeterM(m.points, meterPerPixel) : 0;

  const boundaries = measurements.filter(isAreaBoundary);
  const exclusions = measurements.filter((m) => m.type === 'polygon' && m.isExclusion);
  const tileMarkers = measurements.filter((m) => m.type === 'polygon' && m.isTileMarker);
  // Open paths — length-only. They cannot reach any area figure above, which still sees
  // closed rings exclusively, so every existing total is bit-for-bit what it was.
  const lines = measurements.filter(isLengthMeasurement);

  const grossArea = boundaries.reduce((s, m) => s + areaOf(m), 0);
  const excludedArea = exclusions.reduce((s, m) => s + areaOf(m), 0);
  const netArea = Math.max(0, grossArea - excludedArea);
  const perimeter = boundaries.reduce((s, m) => s + perimeterOf(m), 0);
  const tileArea = tileMarkers.reduce((s, m) => s + areaOf(m), 0);
  const lineLength = lines.reduce(
    (s, m) => s + (meterPerPixel ? pathLengthM(m.points, meterPerPixel, false) : 0),
    0
  );

  return {
    calibrated: !!meterPerPixel,
    grossArea,
    excludedArea,
    netArea,
    perimeter,
    tileArea,
    lineLength,
    lineCount: lines.length,
    spaceCount: boundaries.length,
    measuredSpaces: boundaries.filter((m) => areaOf(m) > 0).length,
  };
}

// Aggregate stats for every room in the project (used by the Export page).
export function computeProjectStats(rooms) {
  const perRoom = (rooms || []).map((room) => ({ room, stats: computeRoomStats(room) }));
  const totals = perRoom.reduce(
    (acc, { stats }) => {
      acc.grossArea += stats.grossArea;
      acc.excludedArea += stats.excludedArea;
      acc.netArea += stats.netArea;
      acc.perimeter += stats.perimeter;
      acc.tileArea += stats.tileArea;
      acc.lineLength += stats.lineLength;
      acc.lineCount += stats.lineCount;
      acc.spaceCount += stats.spaceCount;
      acc.measuredSpaces += stats.measuredSpaces;
      return acc;
    },
    {
      grossArea: 0,
      excludedArea: 0,
      netArea: 0,
      perimeter: 0,
      tileArea: 0,
      lineLength: 0,
      lineCount: 0,
      spaceCount: 0,
      measuredSpaces: 0,
    }
  );
  return {
    perRoom,
    totals,
    calibrated: perRoom.some((x) => x.stats.calibrated),
    anyCalibrated: perRoom.some((x) => x.stats.calibrated),
  };
}

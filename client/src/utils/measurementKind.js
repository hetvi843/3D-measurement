// ASC 3D Takeoff — what KIND of thing a measurement is (pure, dependency-free).
//
// A measurement's `type` decides whether its vertex list is a CLOSED ring or an OPEN path, and
// therefore which figures it yields:
//
//   type: 'polygon'   closed ring  → area + perimeter   (every measurement that has ever existed)
//   type: 'polyline'  open path    → total length + per-segment lengths, NO area
//
// Both are drawn, snapped, edited, rendered and stored by the SAME engine — only the wrap edge
// and the reported figures differ (see geometry.js `edgeCount`).
//
// Backward compatibility is the reason this file is small and boring. Every consumer that
// predates line measurements filters on `type === 'polygon'`, so a polyline is invisible to
// them by construction: it can never leak into an area total, a tile count, a 3D extrusion or
// an existing export column. New behaviour is opted IN here, never defaulted on.

export const POLYGON = 'polygon';
export const POLYLINE = 'polyline';

// An open path — measures length only. Anything without an explicit 'polyline' type is a
// polygon, so measurements saved before this feature keep their exact meaning.
export function isLine(m) {
  return !!m && m.type === POLYLINE;
}

// A closed ring — the historic measurement. Deliberately an exact-match on 'polygon' so an
// unknown future type is treated as neither, rather than silently counted as area.
export function isPolygon(m) {
  return !!m && m.type === POLYGON;
}

// True when the vertex list wraps (closed ring). The single question geometry.js needs asked.
export function isClosed(m) {
  return !isLine(m);
}

// A measurement that contributes AREA: a closed ring that isn't an exclusion, tile marker,
// product or paint overlay. Mirrors the predicate that was previously copy-pasted across the
// canvas, the stats module and the export model.
export function isAreaBoundary(m) {
  return isPolygon(m) && !m.isExclusion && !m.isTileMarker && !m.isProduct && !m.isPaint;
}

// A measurement the user drew to quantify LENGTH (an exterior wall run, a fence line, …).
export function isLengthMeasurement(m) {
  return isLine(m) && !m.isProduct && !m.isPaint;
}

// Every measurement that carries a real-world quantity — area boundaries AND length paths.
// This is what the sidebar list and the export iterate.
export function isQuantified(m) {
  return isAreaBoundary(m) || isLengthMeasurement(m);
}

// Snap sources for the geometry engine: measurements become { points, closed } so an open path
// contributes no phantom wrap edge. Exclusions and markers are included — a corner is a corner
// regardless of what the ring means, which is what makes snapping feel like CAD osnaps.
export function toSnapSource(m) {
  return { points: m.points, closed: isClosed(m) };
}

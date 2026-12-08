// ASC 3D Takeoff — geometry engine.
//
// Pure, dependency-free geometry used by the measurement canvas. Everything here operates in
// "image pixel" space (the coordinate space of the rendered PDF raster). A calibration turns
// that into real-world units by multiplying pixel lengths by `meterPerPixel` (= mmPerPixel /
// 1000). Because calibration AND measurement live in the SAME raster's pixel space, the PDF
// render scale cancels out and does not affect accuracy.
//
// Centralizing the maths here (a) fixes the accuracy issues that were spread across the
// canvas, (b) makes the behaviour unit-testable against known dimensions, and (c) gives Auto
// Detect a single place to repair AI geometry.

// --- basic vector helpers ---------------------------------------------------

export function distance(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.sqrt(dx * dx + dy * dy);
}

// Round a point to a fixed precision. Removes sub-pixel float drift that otherwise produces
// "almost duplicate" vertices and jitter in repeated area calculations.
export function roundPoint(p, decimals = 2) {
  const f = 10 ** decimals;
  return { ...p, x: Math.round(p.x * f) / f, y: Math.round(p.y * f) / f };
}

// --- area / perimeter -------------------------------------------------------

// Signed shoelace area in pixel². Sign encodes winding order (screen coords: y-down, so a
// clockwise ring is positive). Uses a running sum in double precision.
export function signedAreaPx(points) {
  const n = points?.length ?? 0;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function polygonAreaPx(points) {
  return Math.abs(signedAreaPx(points));
}

// Area in m² given a metres-per-pixel scale.
export function polygonAreaM2(points, meterPerPixel) {
  if (!meterPerPixel) return 0;
  return polygonAreaPx(points) * meterPerPixel * meterPerPixel;
}

// --- edges: the one place that decides what a vertex list's segments ARE ------
//
// A vertex list is either a CLOSED ring (last edge wraps back to the first vertex) or an OPEN
// path (no wrap). Every length/label/snap consumer derives its segments from here, so a closed
// polygon and an open polyline can never disagree about their own geometry. `closed` defaults
// to true — the historic behaviour, which keeps every existing caller identical.
export function edgeCount(points, closed = true) {
  const n = points?.length ?? 0;
  if (n < 2) return 0;
  return closed ? n : n - 1;
}

// Per-segment lengths in metres, in vertex order. For a closed ring the final entry is the
// wrap edge (last → first); for an open path it stops at the last real segment.
export function segmentLengthsM(points, meterPerPixel, closed = true) {
  const n = points?.length ?? 0;
  if (!meterPerPixel || n < 2) return [];
  const count = edgeCount(points, closed);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(distance(points[i], points[(i + 1) % n]) * meterPerPixel);
  }
  return out;
}

// Total length in metres along a vertex list. Closed → the polygon perimeter; open → the
// running length of a polyline. ONE length primitive: perimeter and path length are the same
// measurement differing only by the wrap edge, so they can never drift apart.
export function pathLengthM(points, meterPerPixel, closed = true) {
  return segmentLengthsM(points, meterPerPixel, closed).reduce((sum, len) => sum + len, 0);
}

// Perimeter in metres. Points describe a closed ring (last edge wraps to the first vertex).
export function polygonPerimeterM(points, meterPerPixel) {
  return pathLengthM(points, meterPerPixel, true);
}

// --- point / segment relationships ------------------------------------------

// Closest point on segment [a,b] to p, plus the distance and the parametric t in [0,1].
export function closestPointOnSegment(p, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  let t = lenSq === 0 ? 0 : ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const point = { x: a.x + t * abx, y: a.y + t * aby };
  return { point, t, distance: distance(p, point) };
}

// --- segment intersection ---------------------------------------------------

function orientation(p, q, r) {
  const val = (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
  if (Math.abs(val) < 1e-9) return 0; // collinear
  return val > 0 ? 1 : 2;
}

function onSegment(p, q, r) {
  return (
    q.x <= Math.max(p.x, r.x) + 1e-9 &&
    q.x >= Math.min(p.x, r.x) - 1e-9 &&
    q.y <= Math.max(p.y, r.y) + 1e-9 &&
    q.y >= Math.min(p.y, r.y) - 1e-9
  );
}

// Proper/inclusive segment intersection test.
export function segmentsIntersect(p1, p2, p3, p4) {
  const o1 = orientation(p1, p2, p3);
  const o2 = orientation(p1, p2, p4);
  const o3 = orientation(p3, p4, p1);
  const o4 = orientation(p3, p4, p2);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p3, p2)) return true;
  if (o2 === 0 && onSegment(p1, p4, p2)) return true;
  if (o3 === 0 && onSegment(p3, p1, p4)) return true;
  if (o4 === 0 && onSegment(p3, p2, p4)) return true;
  return false;
}

// Intersection point of two infinite lines through the given segments, or null if parallel.
export function lineIntersectionPoint(p1, p2, p3, p4) {
  const d = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
  if (Math.abs(d) < 1e-9) return null;
  const a = p1.x * p2.y - p1.y * p2.x;
  const b = p3.x * p4.y - p3.y * p4.x;
  return {
    x: (a * (p3.x - p4.x) - (p1.x - p2.x) * b) / d,
    y: (a * (p3.y - p4.y) - (p1.y - p2.y) * b) / d,
  };
}

// True if the ring self-intersects (ignores adjacent, shared-vertex edges).
export function isSelfIntersecting(points) {
  const n = points?.length ?? 0;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = points[i];
    const a2 = points[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      // skip edges that share a vertex (adjacent, or first/last wrap)
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      const b1 = points[j];
      const b2 = points[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

// --- cleanup / normalisation ------------------------------------------------

// Drop consecutive vertices closer than `eps` px. Prevents duplicated vertices that would
// corrupt the shoelace sum or leave zero-length edges.
//
// For a CLOSED ring this also removes the wrap duplicate (last≈first), since the ring already
// implies that edge. An OPEN path must keep it: a wall run that finishes back near where it
// started is a legitimate path, and dropping its final vertex would silently shorten the
// measurement. `closed` defaults to true — existing callers are unchanged.
export function dedupeConsecutive(points, eps = 0.5, closed = true) {
  const n = points?.length ?? 0;
  if (n < 2) return points ? [...points] : [];
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = out[out.length - 1];
    if (!prev || distance(prev, points[i]) > eps) out.push(points[i]);
  }
  // remove wrap duplicate (last ~= first) — closed rings only
  if (closed) {
    while (out.length > 1 && distance(out[0], out[out.length - 1]) <= eps) out.pop();
  }
  return out;
}

// Ensure a ring winds clockwise (positive signed area in screen coords). Used to give every
// polygon a consistent orientation after Auto Detect.
export function ensureClockwise(points) {
  if (signedAreaPx(points) < 0) return [...points].reverse();
  return points;
}

// --- joining open paths -----------------------------------------------------

// Join two OPEN paths into one, if a loose end of `a` meets a loose end of `b` within
// `tolerancePx`. Returns { points, distance } — `points` running continuously through the
// joint — or null when they don't meet.
//
// Only endpoint-to-endpoint joins are considered, and each path is reversed as needed so both
// run through the shared end. That makes the result independent of which path was drawn first
// and in which direction: merging A into B gives the same wall run as merging B into A.
export function joinOpenPaths(a, b, tolerancePx) {
  if (!(a?.length >= 2) || !(b?.length >= 2)) return null;

  const aStart = a[0];
  const aEnd = a[a.length - 1];
  const bStart = b[0];
  const bEnd = b[b.length - 1];

  // The four ways two open paths can touch, end to end.
  const candidates = [
    { d: distance(aEnd, bStart), aTail: true, bHead: true },
    { d: distance(aEnd, bEnd), aTail: true, bHead: false },
    { d: distance(aStart, bStart), aTail: false, bHead: true },
    { d: distance(aStart, bEnd), aTail: false, bHead: false },
  ];

  let best = null;
  for (const c of candidates) {
    if (c.d <= tolerancePx && (!best || c.d < best.d)) best = c;
  }
  if (!best) return null;

  // Orient both so the joint sits in the middle: `a` must END at it, `b` must START from it.
  const head = best.aTail ? a : [...a].reverse();
  const tail = best.bHead ? b : [...b].reverse();
  // Drop the duplicate vertex at the seam so the join adds no zero-length segment.
  return { points: [...head, ...tail.slice(1)], distance: best.d };
}

// --- snapping ---------------------------------------------------------------

// Expand a snap source into its real segments. A source is { points, closed } — `closed`
// defaults to true so an existing caller passing bare `{ points }` (a polygon) is unchanged.
// An OPEN source contributes no wrap edge, which is what stops a polyline from snapping to a
// phantom line between its two loose ends.
function segmentsOf(source) {
  const pts = source?.points;
  const n = pts?.length ?? 0;
  if (n < 2) return [];
  const closed = source.closed !== false;
  const out = [];
  for (let i = 0; i < edgeCount(pts, closed); i++) {
    out.push([pts[i], pts[(i + 1) % n]]);
  }
  return out;
}

// Find the best snap target for `point` among other geometry, within a pixel tolerance.
// `sources` is a list of { points, closed } — measurements, detected geometry, anything with
// vertices. `settings` toggles each snap type. Returns { point, type } or null.
//   • endpoint     — an existing vertex (a wall corner / endpoint / measurement vertex)
//   • edge         — the nearest point projected onto an existing segment
//   • intersection — the crossing of two existing segments (a wall intersection)
export function findSnap(point, sources, tolerancePx, settings = {}) {
  const { endpoint = true, edge = true, intersection = true } = settings;
  const usable = (sources || []).filter((s) => s?.points && s.points.length >= 2);

  // Tiered like CAD osnaps: a vertex within tolerance always wins over an edge/intersection,
  // even if an edge is marginally closer — snapping to a corner is what the user intends.
  const nearest = (candidates) => {
    let best = null;
    for (const c of candidates) {
      const d = distance(point, c);
      if (d <= tolerancePx && (!best || d < best.d)) best = { point: { x: c.x, y: c.y }, d };
    }
    return best;
  };

  if (endpoint) {
    const verts = [];
    for (const s of usable) for (const v of s.points) verts.push(v);
    const hit = nearest(verts);
    if (hit) return { point: hit.point, type: 'endpoint' };
  }

  // Segments are derived once and reused by both the intersection and edge passes — the same
  // work the old code did twice, so widening snapping to open paths costs no extra traversal.
  const segs = usable.map(segmentsOf);

  if (intersection) {
    const crossings = [];
    for (let r = 0; r < segs.length; r++) {
      for (let s = r + 1; s < segs.length; s++) {
        for (const [a1, a2] of segs[r]) {
          for (const [b1, b2] of segs[s]) {
            if (!segmentsIntersect(a1, a2, b1, b2)) continue;
            const ip = lineIntersectionPoint(a1, a2, b1, b2);
            if (ip) crossings.push(ip);
          }
        }
      }
    }
    const hit = nearest(crossings);
    if (hit) return { point: hit.point, type: 'intersection' };
  }

  if (edge) {
    const projections = [];
    for (const list of segs) {
      for (const [a, b] of list) projections.push(closestPointOnSegment(point, a, b).point);
    }
    const hit = nearest(projections);
    if (hit) return { point: hit.point, type: 'edge' };
  }

  return null;
}

// --- Auto Detect post-processing -------------------------------------------

// Repair a batch of AI-detected polygons so they are directly usable:
//   • dedupe near-duplicate vertices + close open rings
//   • drop tiny artifacts (area below a fraction of the median, or below an absolute floor)
//   • drop rings that are near-duplicates / heavily overlapping an already-kept ring
//   • give every kept ring a consistent (clockwise) orientation
// Returns the cleaned array of { points, ...meta }.
export function postProcessDetectedPolygons(polys, opts = {}) {
  const { minAreaPx = 25, dupCentroidPx = 8, dedupeEps = 1 } = opts;

  // 1. clean vertices + require a real triangle minimum
  let cleaned = (polys || [])
    .map((poly) => ({ ...poly, points: dedupeConsecutive(poly.points || [], dedupeEps) }))
    .filter((poly) => poly.points.length >= 3);

  // 2. compute areas + centroids
  const withMeta = cleaned.map((poly) => ({
    poly,
    area: polygonAreaPx(poly.points),
    centroid: centroidOf(poly.points),
  }));

  // 3. tiny-artifact floor relative to the median area
  const areas = withMeta.map((m) => m.area).sort((a, b) => a - b);
  const median = areas.length ? areas[Math.floor(areas.length / 2)] : 0;
  const areaFloor = Math.max(minAreaPx, median * 0.02);

  // 4. keep the largest first; skip near-duplicate / overlapping smaller rings
  const kept = [];
  for (const m of withMeta.sort((a, b) => b.area - a.area)) {
    if (m.area < areaFloor) continue;
    const dup = kept.some(
      (k) =>
        distance(k.centroid, m.centroid) < dupCentroidPx &&
        Math.abs(k.area - m.area) / Math.max(k.area, m.area) < 0.15
    );
    if (dup) continue;
    kept.push(m);
  }

  return kept.map((m) => ({ ...m.poly, points: ensureClockwise(m.poly.points) }));
}

export function centroidOf(points) {
  const n = points?.length ?? 0;
  if (n === 0) return { x: 0, y: 0 };
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  return { x: x / n, y: y / n };
}

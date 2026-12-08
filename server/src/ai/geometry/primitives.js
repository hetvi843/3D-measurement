// ASC 3D Takeoff — geometry primitives for the boundary-detection engine.
//
// Scope note (deliberate, not an oversight): the MEASUREMENT geometry engine —
// area/perimeter in real units, snapping, and the repair pass applied when a detection becomes
// a measurement — lives in client/src/utils/geometry.js and REMAINS the only implementation of
// those. It runs where measurements are created (the canvas), and TASK 13 requires approved
// proposals to flow through it rather than through a second, divergent copy.
//
// What lives here is the part that has no client counterpart: turning a soup of line segments
// into topologically-sound closed regions (planar graph → faces → outer perimeter / holes /
// courtyards). These are the small vector helpers that job needs. Everything is pure, works in
// NORMALIZED coordinates (0..1 of the analysed region) and is dependency-free.

export const EPS = 1e-9;

export function distance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Signed shoelace area. Positive = clockwise in screen coords (y grows downward). */
export function signedArea(points) {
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

export function polygonArea(points) {
  return Math.abs(signedArea(points));
}

export function perimeter(points) {
  const n = points?.length ?? 0;
  if (n < 2) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) total += distance(points[i], points[(i + 1) % n]);
  return total;
}

export function centroid(points) {
  const n = points?.length ?? 0;
  if (n === 0) return { x: 0, y: 0 };
  // Area-weighted centroid (the true centre of mass). Falls back to the vertex mean for
  // degenerate rings, where the shoelace area is zero and the weighted form would divide by 0.
  const area = signedArea(points);
  if (Math.abs(area) < EPS) {
    const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: sum.x / n, y: sum.y / n };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  return { x: cx / (6 * area), y: cy / (6 * area) };
}

export function boundsOf(points) {
  if (!points?.length) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Ray-casting containment test. Points exactly on an edge are treated as inside. */
export function pointInPolygon(point, points) {
  const n = points?.length ?? 0;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = points[i];
    const b = points[j];
    if (pointOnSegment(point, a, b)) return true;
    const straddles = a.y > point.y !== b.y > point.y;
    if (!straddles) continue;
    const xCross = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (point.x < xCross) inside = !inside;
  }
  return inside;
}

export function pointOnSegment(p, a, b, tolerance = 1e-7) {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > tolerance) return false;
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  if (dot < -tolerance) return false;
  const lenSq = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  return dot <= lenSq + tolerance;
}

/** True when polygon `inner` lies wholly within `outer` (tested on inner's vertices). */
export function polygonContains(outer, inner) {
  if (!inner?.length || !outer?.length) return false;
  return inner.every((p) => pointInPolygon(p, outer));
}

/** Ensure a ring winds clockwise (positive signed area in screen coordinates). */
export function ensureClockwise(points) {
  return signedArea(points) < 0 ? [...points].reverse() : points;
}

/** Drop consecutive duplicates, including the wrap-around one (last ≈ first). */
export function dedupe(points, eps = 1e-6) {
  const n = points?.length ?? 0;
  if (n < 2) return points ? [...points] : [];
  const out = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (!prev || distance(prev, p) > eps) out.push(p);
  }
  while (out.length > 1 && distance(out[0], out[out.length - 1]) <= eps) out.pop();
  return out;
}

/**
 * Remove vertices that sit (nearly) on the straight line between their neighbours. A traced
 * wall produces long runs of collinear points; collapsing them yields the small, editable
 * vertex count a user actually wants to drag.
 */
export function simplifyCollinear(points, tolerance = 1e-4) {
  const n = points?.length ?? 0;
  if (n < 4) return [...(points || [])];
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const cross = (cur.x - prev.x) * (next.y - prev.y) - (cur.y - prev.y) * (next.x - prev.x);
    const span = distance(prev, next) || EPS;
    // |cross| / |prev→next| is the perpendicular distance from `cur` to that line.
    if (Math.abs(cross) / span > tolerance) out.push(cur);
  }
  return out.length >= 3 ? out : [...points];
}

/** Clamp a point into a normalized [0,1] box. */
export function clamp01(point) {
  return { x: Math.min(1, Math.max(0, point.x)), y: Math.min(1, Math.max(0, point.y)) };
}

/** Round to a fixed precision so repeated runs produce byte-identical geometry. */
export function round(points, decimals = 5) {
  const f = 10 ** decimals;
  return points.map((p) => ({ x: Math.round(p.x * f) / f, y: Math.round(p.y * f) / f }));
}

// --- rectangles (regions: blueprint area, legend area, OCR boxes) ------------

export function rectContains(rect, point) {
  if (!rect) return false;
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

export function rectCorners(rect) {
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
}

export function rectsOverlap(a, b) {
  if (!a || !b) return false;
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/** Intersection-over-union of two rings' bounding boxes — cheap near-duplicate detection. */
export function boundsIou(a, b) {
  const ra = boundsOf(a);
  const rb = boundsOf(b);
  const x1 = Math.max(ra.x, rb.x);
  const y1 = Math.max(ra.y, rb.y);
  const x2 = Math.min(ra.x + ra.width, rb.x + rb.width);
  const y2 = Math.min(ra.y + ra.height, rb.y + rb.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = ra.width * ra.height + rb.width * rb.height - inter;
  return union <= 0 ? 0 : inter / union;
}

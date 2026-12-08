// ASC 3D Takeoff — boundary detection engine (TASK 10).
//
// Turns a soup of line segments (extracted wall candidates) into topologically-sound closed
// regions. This is a real planar-subdivision algorithm, not a heuristic bounding-box guess:
//
//   1. filter        drop segments that are not walls — anything whose midpoint sits inside an
//                    OCR text box, a dimension string, a north arrow, a symbol or the legend
//                    region, plus anything shorter than the noise floor (TASK 10's "ignore
//                    text / dimensions / north arrows / symbols")
//   2. split         cut every segment at its crossings with the others, so the result is a
//                    proper planar graph (no edge passes *through* another)
//   3. weld          snap endpoints onto a tolerance grid, merging vertices that a scan or a
//                    hand-drawn line left a pixel apart
//   4. bridge        close small gaps at dangling endpoints — the "line continuity" problem:
//                    a doorway break or a broken scan line would otherwise leave a room open
//   5. faces         walk half-edges (always taking the clockwise-most turn) to enumerate the
//                    minimal cycles — the closed polygons
//   6. classify      outer perimeter / inner regions / holes / courtyards, by nesting
//
// Coordinates are NORMALIZED (0..1 within the analysed region) throughout, so a result is
// independent of the raster resolution the page happened to be rendered at.
//
// Nothing here is blueprint-specific or hardcoded to one drawing: every threshold is a tunable
// option with a documented default.

import {
  EPS,
  distance,
  signedArea,
  polygonArea,
  perimeter,
  centroid,
  boundsOf,
  pointInPolygon,
  polygonContains,
  dedupe,
  simplifyCollinear,
  rectContains,
  round,
} from './primitives.js';

export const DEFAULT_OPTIONS = {
  // Endpoints closer than this (normalized units) are the same vertex.
  weldTolerance: 0.004,
  // A dangling end is joined to another dangling end within this distance (doorways, scan gaps).
  gapTolerance: 0.02,
  // Segments shorter than this are noise (hatching, symbol strokes, leader-line ticks).
  minSegmentLength: 0.008,
  // Faces smaller than this fraction of the analysed region are artifacts, not spaces.
  minFaceArea: 0.0008,
  // A hole at least this fraction of its parent face is an open space (courtyard/lightwell)
  // rather than a structural void (a column, a duct).
  courtyardMinRatio: 0.05,
  // Collinear-vertex collapse tolerance — keeps the vertex count editable by hand.
  simplifyTolerance: 0.0015,
};

/**
 * @param {Array<{a:{x,y}, b:{x,y}}>} segments  normalized wall candidates
 * @param {object} [options]
 * @param {Array<{x,y,width,height}>} [options.excludeRects]  text/dimension/symbol/legend boxes
 * @returns {{
 *   regions: Array<{ id, points, holes, area, perimeter, centroid, bounds, isCourtyardParent }>,
 *   outerPerimeter: Array<{x,y}>|null,
 *   holes: Array<{ points, area, parentId, isCourtyard }>,
 *   courtyards: Array<{ points, area, parentId }>,
 *   stats: object
 * }}
 */
export function extractBoundaries(segments, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const excludeRects = opts.excludeRects || [];

  const filtered = filterWallSegments(segments, { ...opts, excludeRects });
  const split = splitAtIntersections(filtered);
  const graph = buildGraph(split, opts.weldTolerance);
  bridgeGaps(graph, opts.gapTolerance);
  // Last-resort continuity: an endpoint left dangling after gap-bridging is snapped onto the wall
  // it stops just short of (a near-miss T-junction). Nothing already closed is touched.
  snapDanglingToEdges(graph, opts.gapTolerance);

  const components = connectedComponents(graph);
  const componentFaces = components.map((component) => extractFaces(graph, component));

  // Bounded faces have POSITIVE signed area under the clockwise-most traversal rule (screen
  // coordinates, y down); each connected component also yields exactly one NEGATIVE face —
  // the ring around its own outside.
  //
  // Faces are kept TAGGED WITH THEIR COMPONENT, which is what makes hole detection correct.
  // Within one connected component a planar subdivision's faces can never nest, so nesting only
  // ever happens BETWEEN components — an island of wall drawn inside another region. That island
  // is the only thing that may become a hole.
  const bounded = [];
  const outerRings = [];
  for (let c = 0; c < componentFaces.length; c++) {
    for (const face of componentFaces[c]) {
      const ring = simplifyCollinear(dedupe(face.points), opts.simplifyTolerance);
      if (ring.length < 3) continue;
      const area = polygonArea(ring);
      if (face.signed > 0) {
        if (area >= opts.minFaceArea) bounded.push({ points: ring, area, component: c });
      } else {
        // Reverse so an outer ring reads clockwise like every other polygon we emit.
        outerRings.push({ points: [...ring].reverse(), area, component: c });
      }
    }
  }

  // The overall external perimeter is the largest component's outer ring (TASK 5's default
  // rule, "use external perimeter", is a *knowledge* rule — the engine simply supplies it).
  const outerPerimeter =
    outerRings.length > 0
      ? round(outerRings.reduce((max, r) => (r.area > max.area ? r : max)).points)
      : null;

  // --- nesting ---------------------------------------------------------------
  //
  // An island of wall drawn INSIDE another region — a lift/stair core in the middle of a floor
  // plate, a lightwell, a service shaft — is a separate connected component. Two things are true
  // about it at once, and getting either wrong corrupts the areas:
  //
  //   1. It punches a HOLE in the region it sits in. The corridor wrapping a core is a RING, and
  //      its floor area is the ring, not the whole plate. Miss this and every floor is
  //      over-measured by the size of its core.
  //   2. Its own interior is still a REGION. The inside of that core is the lift and the stair —
  //      real, measurable, classifiable spaces.
  //
  // The hole is therefore the nested component's OUTER RING, and its interior faces SURVIVE as
  // spaces. (An earlier version treated any contained face as a hole, which silently deleted the
  // lift and the stair from every floor that had a central core.)
  //
  // Whether a nested interior is a room or a void — a lift shaft versus a lightwell — is a
  // SEMANTIC question that geometry cannot answer. So it is proposed, like everything else, and
  // the user accepts it or rejects it. The platform does not guess.
  const sorted = [...bounded].sort((a, b) => b.area - a.area);
  const regions = sorted.map((face, index) => ({
    id: `region-${index}`,
    points: round(face.points),
    holes: [],
    area: face.area,
    perimeter: perimeter(face.points),
    centroid: centroid(face.points),
    bounds: boundsOf(face.points),
    component: face.component,
    isCourtyardParent: false,
  }));

  // Each component's outer ring — the only shape that can become a hole.
  const ringByComponent = new Map();
  for (const ring of outerRings) {
    const existing = ringByComponent.get(ring.component);
    if (!existing || ring.area > existing.area) ringByComponent.set(ring.component, ring);
  }

  const holes = [];
  for (const [component, ring] of ringByComponent) {
    // The smallest region from a DIFFERENT component that wholly contains this island. Smallest,
    // so a core inside a corridor inside a floor plate belongs to the corridor, not the plate.
    let parent = null;
    for (const region of regions) {
      if (region.component === component) continue;
      if (!polygonContains(region.points, ring.points)) continue;
      if (!parent || region.area < parent.area) parent = region;
    }
    if (!parent) continue;

    const points = round(ring.points);
    const isCourtyard = ring.area / parent.area >= opts.courtyardMinRatio;
    parent.holes.push(points);
    parent.isCourtyardParent = parent.isCourtyardParent || isCourtyard;
    holes.push({ points, area: ring.area, parentId: parent.id, isCourtyard });
  }

  // The parent's area must be NET of its holes, or every downstream number — the space schedule,
  // the asset quantity, the reserve-fund apportionment — is inflated by the core it wraps.
  for (const region of regions) {
    for (const hole of region.holes) {
      region.area -= polygonArea(hole);
    }
  }

  const spaces = regions.map(({ component, ...rest }) => rest);

  return {
    regions: spaces,
    outerPerimeter,
    holes,
    courtyards: holes.filter((h) => h.isCourtyard).map(({ points, area, parentId }) => ({ points, area, parentId })),
    stats: {
      inputSegments: segments?.length ?? 0,
      wallSegments: filtered.length,
      splitSegments: split.length,
      vertices: graph.nodes.length,
      components: components.length,
      regions: spaces.length,
      holes: holes.length,
    },
  };
}

// --- 1. filtering -----------------------------------------------------------

/**
 * Keep only plausible WALL segments.
 *
 * `excludeRects` is how TASK 10's "ignore text, dimensions, north arrows, symbols" is honoured
 * without hardcoding a single blueprint rule: the caller passes the OCR text boxes (which mark
 * exactly where the text, dimension strings and annotation glyphs are) plus the legend region,
 * and line work living inside them is dropped. The evidence comes from the page itself; nothing
 * about the drawing is assumed.
 *
 * A segment is excluded only when it lies WHOLLY inside a box — BOTH endpoints in. It is NOT
 * enough for its midpoint to land there, and the difference is not academic:
 *
 *   A room label sits in the MIDDLE of its room. A dimension string sits ON the wall it
 *   dimensions. So a long structural wall very often has its midpoint under some text — and a
 *   midpoint rule then DELETES THE WALL. The room fails to close, no face is found, and the room
 *   silently disappears from the analysis. (Exactly this happened to a balcony whose outer wall
 *   ran past the legend's "ST" row.)
 *
 * A glyph stroke or a tick mark, by contrast, is entirely contained in its own text box, so the
 * containment rule still removes it. The asymmetry of harm settles the trade: a wall wrongly
 * deleted loses a whole room, while a dimension line wrongly kept is a stray segment that closes
 * no face — or at worst adds a sliver the area floor discards and the user would reject anyway.
 * When in doubt, keep the line.
 */
export function filterWallSegments(segments, { minSegmentLength, excludeRects = [] } = {}) {
  const minLength = minSegmentLength ?? DEFAULT_OPTIONS.minSegmentLength;
  return (segments || []).filter((seg) => {
    if (!seg?.a || !seg?.b) return false;
    if (distance(seg.a, seg.b) < minLength) return false;
    return !excludeRects.some((rect) => rectContains(rect, seg.a) && rectContains(rect, seg.b));
  });
}

// --- 2. planarisation -------------------------------------------------------

/** Cut every segment at each point where another segment crosses it. */
export function splitAtIntersections(segments) {
  const cuts = segments.map(() => []);

  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      const hit = properIntersection(segments[i], segments[j]);
      if (!hit) continue;
      cuts[i].push(hit);
      cuts[j].push(hit);
    }
  }

  const out = [];
  for (let i = 0; i < segments.length; i++) {
    const { a, b } = segments[i];
    if (cuts[i].length === 0) {
      out.push({ a, b });
      continue;
    }
    // Order the cut points along the segment, then emit the pieces between them.
    const ordered = [a, ...cuts[i], b]
      .map((p) => ({ p, t: paramOn(a, b, p) }))
      .sort((m, n) => m.t - n.t)
      .map((m) => m.p);
    for (let k = 0; k < ordered.length - 1; k++) {
      if (distance(ordered[k], ordered[k + 1]) > EPS) {
        out.push({ a: ordered[k], b: ordered[k + 1] });
      }
    }
  }
  return out;
}

// Crossing point of two segments, excluding shared endpoints (those need no split).
function properIntersection(s1, s2) {
  const { a: p1, b: p2 } = s1;
  const { a: p3, b: p4 } = s2;
  const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
  if (Math.abs(d) < EPS) return null; // parallel or collinear

  const t = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
  const u = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
  const inside = (v) => v > 1e-6 && v < 1 - 1e-6;
  // A true crossing needs the intersection strictly inside at least one segment; a T-junction
  // (endpoint of one landing mid-way along the other) still requires the other to be split.
  if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
  if (!inside(t) && !inside(u)) return null;

  return { x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) };
}

function paramOn(a, b, p) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < EPS) return 0;
  return ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
}

// --- 3. welding into a graph ------------------------------------------------

export function buildGraph(segments, tolerance) {
  const nodes = [];
  const index = new Map(); // quantised key → node id

  const key = (p) => {
    const q = Math.max(tolerance, 1e-6);
    return `${Math.round(p.x / q)}:${Math.round(p.y / q)}`;
  };

  const nodeFor = (p) => {
    // Check the 3×3 neighbourhood so two points either side of a cell boundary still weld.
    const q = Math.max(tolerance, 1e-6);
    const cx = Math.round(p.x / q);
    const cy = Math.round(p.y / q);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const found = index.get(`${cx + dx}:${cy + dy}`);
        if (found !== undefined && distance(nodes[found].point, p) <= tolerance) return found;
      }
    }
    const id = nodes.length;
    nodes.push({ id, point: { x: p.x, y: p.y }, edges: [] });
    index.set(key(p), id);
    return id;
  };

  const edges = [];
  const seen = new Set();
  for (const seg of segments) {
    const u = nodeFor(seg.a);
    const v = nodeFor(seg.b);
    if (u === v) continue; // welded to nothing
    const pairKey = u < v ? `${u}-${v}` : `${v}-${u}`;
    if (seen.has(pairKey)) continue; // duplicate/overlapping wall line
    seen.add(pairKey);
    const id = edges.length;
    edges.push({ id, u, v });
    nodes[u].edges.push(id);
    nodes[v].edges.push(id);
  }

  return { nodes, edges, seen };
}

// --- 4. gap bridging (line continuity) --------------------------------------

/**
 * Join dangling endpoints that are close enough to be the same wall interrupted by a doorway,
 * a scan artefact or a hand-drawn break. Without this, one broken pixel leaves a room open and
 * NO face is found for it — the single most common reason naive detection returns nothing.
 */
export function bridgeGaps(graph, tolerance) {
  const dangling = graph.nodes.filter((n) => n.edges.length === 1);
  const used = new Set();

  // Nearest-first, so a gap is closed by its true partner rather than an arbitrary neighbour.
  const candidates = [];
  for (let i = 0; i < dangling.length; i++) {
    for (let j = i + 1; j < dangling.length; j++) {
      const d = distance(dangling[i].point, dangling[j].point);
      if (d <= tolerance) candidates.push({ d, a: dangling[i], b: dangling[j] });
    }
  }
  candidates.sort((m, n) => m.d - n.d);

  let bridged = 0;
  for (const { a, b } of candidates) {
    if (used.has(a.id) || used.has(b.id)) continue;
    const pairKey = a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
    if (graph.seen.has(pairKey)) continue;
    graph.seen.add(pairKey);
    const id = graph.edges.length;
    graph.edges.push({ id, u: a.id, v: b.id, bridged: true });
    a.edges.push(id);
    b.edges.push(id);
    used.add(a.id);
    used.add(b.id);
    bridged++;
  }
  return bridged;
}

/**
 * The continuity fix `bridgeGaps` cannot make: a wall that stops just short of the MIDDLE of
 * another wall (a T-junction a hair shy of touching — routine on a scan, and on hand-drawn plans)
 * leaves a dangling endpoint with no dangling PARTNER to bridge to, so the room never closes and
 * silently vanishes. Here that endpoint is snapped onto the nearest wall EDGE within tolerance,
 * splitting the edge so the graph is genuinely connected. It runs AFTER bridgeGaps and only ever
 * acts on what is still dangling, so a plan whose walls already meet is left exactly as it was.
 */
export function snapDanglingToEdges(graph, tolerance) {
  let snapped = 0;
  const dangling = graph.nodes.filter((node) => node.edges.length === 1);
  for (const node of dangling) {
    if (node.edges.length !== 1) continue; // a previous snap may have already connected it
    let best = null;
    for (const edge of graph.edges) {
      if (edge.u === node.id || edge.v === node.id) continue; // not its own wall
      const a = graph.nodes[edge.u].point;
      const b = graph.nodes[edge.v].point;
      const proj = projectOnSegment(node.point, a, b);
      // A genuine T into the BODY of the wall. Near an endpoint is welding's / bridging's job, and
      // acting there would fight them.
      if (proj.t <= 0.02 || proj.t >= 0.98) continue;
      if (proj.dist > tolerance) continue;
      if (!best || proj.dist < best.dist) best = { edge, ...proj };
    }
    if (best) {
      splitEdgeAt(graph, best.edge, best.point, node);
      snapped++;
    }
  }
  return snapped;
}

function projectOnSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq : 0;
  const point = { x: a.x + t * dx, y: a.y + t * dy };
  return { t, point, dist: distance(p, point) };
}

// Insert a node on `edge` at `point` and connect `from` to it — one edge becomes three. Edge and
// node ids stay equal to their array index, which extractFaces (half-edge id = edge.id * 2) needs.
function splitEdgeAt(graph, edge, point, from) {
  const w = { id: graph.nodes.length, point: { x: point.x, y: point.y }, edges: [] };
  graph.nodes.push(w);

  const oldV = edge.v;
  graph.nodes[oldV].edges = graph.nodes[oldV].edges.filter((id) => id !== edge.id);
  edge.v = w.id; // repurpose the existing edge as u → w
  w.edges.push(edge.id);

  const e2 = { id: graph.edges.length, u: w.id, v: oldV };
  graph.edges.push(e2);
  w.edges.push(e2.id);
  graph.nodes[oldV].edges.push(e2.id);

  const e3 = { id: graph.edges.length, u: from.id, v: w.id };
  graph.edges.push(e3);
  from.edges.push(e3.id);
  w.edges.push(e3.id);
}

// --- 5. face extraction -----------------------------------------------------

export function connectedComponents(graph) {
  const seen = new Set();
  const components = [];
  for (const node of graph.nodes) {
    if (seen.has(node.id) || node.edges.length === 0) continue;
    const stack = [node.id];
    const component = [];
    seen.add(node.id);
    while (stack.length) {
      const current = stack.pop();
      component.push(current);
      for (const edgeId of graph.nodes[current].edges) {
        const edge = graph.edges[edgeId];
        const other = edge.u === current ? edge.v : edge.u;
        if (!seen.has(other)) {
          seen.add(other);
          stack.push(other);
        }
      }
    }
    components.push(component);
  }
  return components;
}

/**
 * Enumerate the minimal cycles (faces) of one connected component.
 *
 * Each undirected edge becomes two half-edges. Walking a face means: arrive at v along h, then
 * leave along the half-edge that is the CLOCKWISE-most turn from the way you came — i.e. the
 * neighbour immediately before h's twin in the counter-clockwise angular order around v. That
 * rule traces every minimal cycle exactly once and gives bounded faces a positive signed area
 * in screen coordinates (y down); each component's single negative face is its outer ring.
 */
export function extractFaces(graph, component) {
  const componentSet = new Set(component);

  // Half-edge h: even id = u→v, odd id = v→u (twin = h ^ 1).
  const half = [];
  for (const edge of graph.edges) {
    if (!componentSet.has(edge.u)) {
      half.push(null, null); // keep ids aligned with edge ids
      continue;
    }
    half.push({ id: edge.id * 2, from: edge.u, to: edge.v });
    half.push({ id: edge.id * 2 + 1, from: edge.v, to: edge.u });
  }

  // Counter-clockwise angular order of the half-edges leaving each vertex.
  const outgoing = new Map();
  for (const h of half) {
    if (!h) continue;
    const list = outgoing.get(h.from) || [];
    const from = graph.nodes[h.from].point;
    const to = graph.nodes[h.to].point;
    list.push({ h, angle: Math.atan2(to.y - from.y, to.x - from.x) });
    outgoing.set(h.from, list);
  }
  for (const list of outgoing.values()) list.sort((a, b) => a.angle - b.angle);

  const positionOf = new Map(); // half-edge id → index in its vertex's sorted list
  for (const list of outgoing.values()) {
    list.forEach((entry, i) => positionOf.set(entry.h.id, i));
  }

  const nextHalf = (h) => {
    const twinId = h.id ^ 1;
    const list = outgoing.get(h.to);
    if (!list || list.length === 0) return null;
    const idx = positionOf.get(twinId);
    if (idx === undefined) return null;
    return list[(idx - 1 + list.length) % list.length].h;
  };

  const visited = new Set();
  const faces = [];
  for (const h of half) {
    if (!h || visited.has(h.id)) continue;
    const cycle = [];
    let current = h;
    let guard = 0;
    const limit = half.length * 2 + 8;
    while (current && !visited.has(current.id) && guard++ < limit) {
      visited.add(current.id);
      cycle.push(current);
      current = nextHalf(current);
    }
    if (cycle.length < 3) continue;
    // A dead-end spur is walked out-and-back; it encloses no area and drops out here.
    const points = cycle.map((edge) => graph.nodes[edge.from].point);
    const signed = signedArea(points);
    if (Math.abs(signed) < EPS) continue;
    faces.push({ points, signed });
  }
  return faces;
}

// --- helpers exposed for the pipeline / tests -------------------------------

/** Which region (if any) contains a point — used to attach a text label to its space. */
export function regionContaining(regions, point) {
  // Smallest containing region wins: a label inside a room that is itself inside a floor plate
  // belongs to the room.
  let best = null;
  for (const region of regions) {
    if (!pointInPolygon(point, region.points)) continue;
    // A point inside one of the region's holes is NOT inside the region.
    if ((region.holes || []).some((hole) => pointInPolygon(point, hole))) continue;
    if (!best || region.area < best.area) best = region;
  }
  return best;
}

export default extractBoundaries;

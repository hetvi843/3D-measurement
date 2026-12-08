// ASC 3D Takeoff — reference-based room detection.
//
// The user picks ONE room they trust, saves it as a reference, and asks "find the rooms like this
// one". This is the geometry that answers, BEFORE any language model is consulted: a reference is
// a fingerprint of a real space, and every traced face on the page is scored against it.
//
// A fingerprint is exactly what the requirement lists — and each part is derived from marks that
// are actually on the drawing, never guessed:
//
//   polygon shape          vertex count + scale-free compactness (perimeter²/area)
//   OCR label              the code the label carries ("SL 501" → "SL"); the strongest signal
//   wall thickness         the offset to the nearest parallel wall line (null on single-line CAD)
//   room size              area + bounding box
//   relative text position where the label sits inside the room, as a fraction of its size
//   symbols / dimensions   the other text inside the room (a fixture tag vs a dimension string)
//
// ONE `buildSignature` produces that fingerprint for BOTH the reference and every candidate, so
// the comparison is symmetric and there is a single description of what "a room" is. Pure,
// deterministic, and dependency-free beyond the shared geometry primitives.

import {
  boundsOf,
  boundsIou,
  centroid,
  distance,
  perimeter,
  pointInPolygon,
  polygonArea,
} from './primitives.js';
import { isSpaceLabel } from './labelSpaces.js';

// A candidate this close to the reference polygon IS the reference room the user selected — don't
// re-propose the room they already have.
const SELF_IOU = 0.9;

// Score gates. A label code that matches lets a rougher geometric fit still count (the label is
// strong evidence of the same TYPE of room); an unlabelled candidate must fit on geometry alone.
const CERTAIN_WITH_LABEL = 0.72;
const CERTAIN_GEOMETRY_ONLY = 0.85;
const UNCERTAIN_WITH_LABEL = 0.5;
const UNCERTAIN_GEOMETRY_ONLY = 0.72;

/**
 * Detect the rooms similar to a reference, using geometry alone.
 *
 * @param {object} input
 * @param {{ points, label }} input.reference  the room the user saved (page-normalized polygon)
 * @param {Array} input.faces                  traced regions from the boundary engine
 * @param {Array} input.blocks                 OCR blocks (page-normalized bboxes)
 * @param {Array} input.segments               wall-candidate segments (page-normalized)
 * @returns {{ spaces: Array, meta: object }}   spaces in the SAME shape proposeSpacesFromLabels
 *          emits, so the pipeline classifies, bands and reviews them exactly like any other.
 */
export function proposeSpacesFromReference({ reference, faces = [], blocks = [], segments = [] }) {
  const ref = buildSignature({ points: reference.points, label: reference.label, blocks, segments });

  const spaces = [];
  let certain = 0;
  let uncertain = 0;

  for (const face of faces) {
    // The reference room itself is a perfect match — skip it; the user already has it.
    if (boundsIou(ref.points, face.points) >= SELF_IOU) continue;

    const sig = buildSignature({ points: face.points, label: labelInFace(face, blocks), blocks, segments });
    const match = compareSignatures(ref, sig);
    if (match.verdict === 'reject') continue;

    const isCertain = match.verdict === 'match';
    isCertain ? certain++ : uncertain++;

    spaces.push({
      // The candidate's OWN label, never the reference's — a matched room already carries the same
      // code, and an unlabelled one must not be handed a name it does not have.
      label: sig.label,
      points: face.points,
      // A confident geometric twin of the reference is medium/high; an uncertain one is banded LOW
      // so it cannot be swept up in a bulk approve — it is exactly the candidate the AI, or the
      // user, validates.
      confidence: isCertain ? clamp(0.6 + 0.3 * match.score) : clamp(0.35 + 0.2 * match.score),
      // Starts with "geometry" so the rest of the pipeline treats it as traced (it is), and the UI
      // attributes the boundary to the drawing's own wall lines.
      source: 'geometry-reference',
      labelBox: null,
      holes: face.holes || [],
      uncertain: !isCertain,
      reasoning:
        `This room matches the reference “${ref.label || 'selected room'}” on ${match.reason}. ` +
        (isCertain ? 'It is a confident geometric match.' : 'The match is close but not exact — confirm it before approving.'),
    });
  }

  // Biggest first, same ordering as every other proposal set.
  spaces.sort((a, b) => polygonArea(b.points) - polygonArea(a.points));
  return { spaces, meta: { candidates: spaces.length, certain, uncertain } };
}

// --- signature --------------------------------------------------------------

/** The fingerprint of one room: everything the requirement says a reference should include. */
export function buildSignature({ points, label = '', blocks = [], segments = [] }) {
  const bounds = boundsOf(points);
  const area = polygonArea(points);
  const peri = perimeter(points);
  const centre = centroid(points);
  const interior = interiorText(points, blocks, label);

  return {
    points,
    label: String(label || '').trim(),
    labelKey: labelCode(label),
    area,
    bounds,
    aspect: aspectOf(bounds),
    vertexCount: points.length,
    // Scale-free shape signature: a square is ~16, a circle ~12.6, a long thin room much larger.
    compactness: area > 0 ? (peri * peri) / area : 0,
    wallThickness: wallThickness(points, segments),
    textOffset: interior.labelOffset, // {x,y} fraction of the bbox, or null
    symbolCount: interior.symbols,
    dimensionCount: interior.dimensions,
  };
}

/**
 * Compare two fingerprints. The label code is a HARD gate: when the reference room carries a code
 * (like "SL"), a candidate must carry the SAME code to match. A corridor "CORR", a balcony "B", or
 * an UNLABELLED off-cut that merely happens to be the same size are all different rooms — and
 * refusing them is what keeps unrelated rooms out. (An off-cut with no label is the trap: geometry
 * alone cannot tell it from a real room, so a labelled reference does not accept an unlabelled
 * twin.) Only when the reference itself is unlabelled do we fall back to geometry-only matching.
 */
export function compareSignatures(ref, cand) {
  const labelMatch = Boolean(ref.labelKey && ref.labelKey === cand.labelKey);
  if (ref.labelKey && !labelMatch) {
    return { verdict: 'reject', score: 0, reason: 'a different or missing label code' };
  }

  const sizeScore = ratio(ref.area, cand.area);
  const aspectScore = 1 - Math.min(1, Math.abs(ref.aspect - cand.aspect));
  const shapeScore = ratio(ref.compactness, cand.compactness);
  const vertexScore =
    ref.vertexCount === cand.vertexCount
      ? 1
      : Math.max(0, 1 - Math.abs(ref.vertexCount - cand.vertexCount) / Math.max(ref.vertexCount, 1));
  const soft = softScore(ref, cand);

  const score = 0.35 * sizeScore + 0.2 * aspectScore + 0.2 * shapeScore + 0.15 * vertexScore + 0.1 * soft;

  const reason = labelMatch
    ? `the same “${ref.labelKey}” code and a ${(score * 100).toFixed(0)}% geometric fit`
    : `a ${(score * 100).toFixed(0)}% geometric fit`;

  const certain = labelMatch ? score >= CERTAIN_WITH_LABEL : score >= CERTAIN_GEOMETRY_ONLY;
  const uncertain = labelMatch ? score >= UNCERTAIN_WITH_LABEL : score >= UNCERTAIN_GEOMETRY_ONLY;

  return { verdict: certain ? 'match' : uncertain ? 'uncertain' : 'reject', score, reason };
}

// --- saved templates --------------------------------------------------------

/** The subset of a fingerprint that is worth persisting as a room template. */
export function toStoredSignature(signature) {
  return {
    labelKey: signature.labelKey,
    area: signature.area,
    aspect: signature.aspect,
    vertexCount: signature.vertexCount,
    compactness: signature.compactness,
    wallThickness: signature.wallThickness ?? null,
    textOffset: signature.textOffset ?? null,
    symbolCount: signature.symbolCount,
    dimensionCount: signature.dimensionCount,
  };
}

/**
 * The best stored template a candidate room matches, or null. Uses the SAME scored comparison as
 * live reference detection — including the label-code hard gate — so a template applies only to a
 * room of the same code AND shape, never to an unrelated one.
 */
export function matchStoredTemplate(templates, candidateSignature) {
  let best = null;
  for (const template of templates || []) {
    if (!template?.signature) continue;
    const match = compareSignatures(template.signature, candidateSignature);
    if (match.verdict === 'reject') continue;
    if (!best || match.score > best.score) best = { template, score: match.score };
  }
  return best?.template ?? null;
}

// --- signal helpers ---------------------------------------------------------

// The reusable soft signals: wall thickness, relative text position, and interior text. Each is
// only compared when BOTH rooms could measure it; when neither can (a plain room on a single-line
// CAD drawing), the signal is simply absent and does not drag the score either way.
function softScore(ref, cand) {
  const parts = [];
  if (ref.wallThickness != null && cand.wallThickness != null) {
    parts.push(ratio(ref.wallThickness, cand.wallThickness));
  }
  if (ref.textOffset && cand.textOffset) {
    parts.push(1 - Math.min(1, distance(ref.textOffset, cand.textOffset)));
  }
  parts.push(countSimilarity(ref.symbolCount, cand.symbolCount));
  parts.push(countSimilarity(ref.dimensionCount, cand.dimensionCount));
  return parts.reduce((a, b) => a + b, 0) / parts.length;
}

/** The label's printed code with its number stripped: "SL 501" → "SL", "B" → "B". */
function labelCode(label) {
  return String(label || '')
    .toUpperCase()
    .replace(/[^A-Z]+/g, ' ')
    .trim();
}

/** The single OCR label that names a face — the space-label block nearest its centroid. */
function labelInFace(face, blocks) {
  const centre = face.centroid || centroid(face.points);
  let best = null;
  let bestDist = Infinity;
  for (const block of blocks) {
    if (!block?.bbox || !isSpaceLabel(block.text)) continue;
    const c = { x: block.bbox.x + block.bbox.width / 2, y: block.bbox.y + block.bbox.height / 2 };
    if (!pointInPolygon(c, face.points)) continue;
    const d = distance(c, centre);
    if (d < bestDist) {
      bestDist = d;
      best = block;
    }
  }
  return best ? String(best.text).trim() : '';
}

/** Symbols vs dimensions inside a room, and where its own label sits relative to its centre. */
function interiorText(points, blocks, label) {
  const bounds = boundsOf(points);
  const centre = centroid(points);
  const diag = Math.hypot(bounds.width, bounds.height) || 1;
  const wanted = labelCode(label);

  let symbols = 0;
  let dimensions = 0;
  let labelOffset = null;

  for (const block of blocks) {
    if (!block?.bbox) continue;
    const c = { x: block.bbox.x + block.bbox.width / 2, y: block.bbox.y + block.bbox.height / 2 };
    if (!pointInPolygon(c, points)) continue;

    // The room's own name defines the relative text position; it is not counted as a "symbol".
    if (wanted && labelCode(block.text) === wanted && !labelOffset) {
      labelOffset = { x: (c.x - centre.x) / diag, y: (c.y - centre.y) / diag };
      continue;
    }
    // Reuse the existing space-label test rather than re-deriving what a dimension looks like.
    if (isSpaceLabel(block.text)) symbols++;
    else dimensions++;
  }

  return { symbols, dimensions, labelOffset };
}

/**
 * Wall thickness at a room: the offset to the nearest wall line running PARALLEL to one of the
 * room's edges (the outer leaf of a double-drawn wall). Null when the drawing uses single lines —
 * a legitimate, common answer, and one the soft-score treats as "unmeasurable", not "zero".
 */
function wallThickness(points, segments) {
  if (!segments?.length) return null;
  const offsets = [];
  const maxThickness = 0.03; // walls thicker than 3% of the page are not walls

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const len = distance(a, b);
    if (len < 1e-6) continue;
    const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };

    let nearest = Infinity;
    for (const seg of segments) {
      if (!seg?.a || !seg?.b) continue;
      const sl = distance(seg.a, seg.b);
      if (sl < 1e-6) continue;
      const sdir = { x: (seg.b.x - seg.a.x) / sl, y: (seg.b.y - seg.a.y) / sl };
      // Parallel (or anti-parallel) to this edge?
      if (Math.abs(sdir.x * dir.x + sdir.y * dir.y) < 0.98) continue;
      // Perpendicular offset of the segment's midpoint from the edge's line.
      const mid = { x: (seg.a.x + seg.b.x) / 2, y: (seg.a.y + seg.b.y) / 2 };
      const off = Math.abs((mid.x - a.x) * -dir.y + (mid.y - a.y) * dir.x);
      if (off > 1e-4 && off <= maxThickness && off < nearest) nearest = off;
    }
    if (nearest !== Infinity) offsets.push(nearest);
  }

  if (offsets.length === 0) return null;
  offsets.sort((m, n) => m - n);
  return offsets[Math.floor(offsets.length / 2)];
}

// --- small numeric helpers --------------------------------------------------

const clamp = (v) => Math.round(Math.min(0.95, Math.max(0.05, v)) * 100) / 100;

/** Symmetric ratio of two positive quantities: 1 when equal, → 0 as they diverge. */
function ratio(a, b) {
  const hi = Math.max(a, b);
  if (hi <= 0) return 1;
  return Math.max(0, Math.min(a, b)) / hi;
}

function countSimilarity(a, b) {
  const hi = Math.max(a, b);
  return hi === 0 ? 1 : 1 - Math.abs(a - b) / hi;
}

function aspectOf(bounds) {
  const hi = Math.max(bounds.width, bounds.height);
  return hi <= 0 ? 1 : Math.min(bounds.width, bounds.height) / hi;
}

export default proposeSpacesFromReference;

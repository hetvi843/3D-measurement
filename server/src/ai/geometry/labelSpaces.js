// ASC 3D Takeoff — proposing spaces from page labels + extracted geometry.
//
// The bridge between "what the page SAYS" (OCR text blocks) and "what the page IS" (closed
// regions from the boundary engine). Two evidence paths, strongest first:
//
//   geometry   the boundary engine found real closed faces → a label inside a face names that
//              face. The polygon is REAL: it came from the drawing's own wall lines.
//   label-cell no usable wall geometry (a flat raster, a photo of a plan) → each label gets a
//              cell bounded by the midpoints to its neighbouring labels. This is an ESTIMATE
//              and is scored as one: it lands in the low/medium confidence band, so the user
//              must review and reshape it. It is never presented as a measured boundary.
//
// Used by MockProvider (so the whole review workflow runs with no credentials) and by the
// pipeline as the fallback when a live vision model returns no usable polygon for a label it
// nonetheless found. Deterministic and pure.

import {
  boundsOf,
  centroid,
  clamp01,
  distance,
  pointInPolygon,
  polygonArea,
  rectContains,
  rectCorners,
  round,
} from './primitives.js';

// Text that is NOT a space label. TASK 10: "Ignore text, dimensions, north arrows, symbols."
// Each rule keys off the shape of the string, never off a specific drawing's vocabulary.
const DIMENSION_RE = /^[\d\s.,'"×x/+\-–—]+(mm|cm|m|m2|m²|sq|sqm|ft|ft2|"|')?$/i;
const SCALE_RE = /\b1\s*[:/]\s*\d+\b/;
const NORTH_RE = /^(n|north|true\s*north|magnetic\s*north)$/i;
const LEVEL_RE = /^(ffl|sfl|rl|level|datum)\b/i; // spot levels / datum callouts
// Dimension ANNOTATIONS that carry a letter (so DIMENSION_RE lets them through): a diameter mark,
// or a number followed by a setting-out keyword — "Ø150", "150 DIA", "1500 CRS", "3 TYP", "NTS".
// Keyed on the shape, never a drawing's vocabulary; "3 BEDROOM" is untouched (bedroom isn't one).
const DIM_ANNOTATION_RE = /^(?:[⌀ø]\s*\d|\d[\d\s.,x×/]*\s*(?:dia|crs|nts|typ|deg|cts|o\/c|c\/c)\b)/i;
// An OCR read this uncertain must not be trusted to NAME a measurement — it is kept for legend
// review, but not used to label a room. Real labels on a poor scan still clear this comfortably.
const LABEL_CONFIDENCE_FLOOR = 0.3;
const HAS_LETTER_RE = /[A-Za-z]/;

/** True when an OCR block plausibly NAMES a space (rather than annotating the drawing). */
export function isSpaceLabel(text) {
  const value = String(text || '').trim();
  if (value.length === 0 || value.length > 48) return false;
  if (!HAS_LETTER_RE.test(value)) return false; // pure numerals — a dimension
  if (DIMENSION_RE.test(value)) return false; // "3600mm", "12.5 m²"
  if (DIM_ANNOTATION_RE.test(value)) return false; // "Ø150", "150 DIA", "1500 CRS"
  if (SCALE_RE.test(value)) return false; // "1:100"
  if (NORTH_RE.test(value)) return false; // the north arrow's glyph
  if (LEVEL_RE.test(value)) return false; // "FFL 24.500"
  return true;
}

/**
 * @param {object} input
 * @param {Array} input.blocks           OCR blocks (normalized bboxes)
 * @param {Array} input.faces            regions from extractBoundaries() — may be empty
 * @param {object|null} input.region     the analysed blueprint region (normalized, usually 0..1)
 * @param {Array} input.excludeRegions   areas whose text is not space labels (e.g. the legend)
 * @returns {Array<{ label, points, confidence, source, reasoning, labelBox }>}
 */
export function proposeSpacesFromLabels({
  blocks = [],
  faces = [],
  region = null,
  excludeRegions = [],
  knowledge = null,
} = {}) {
  const labels = (blocks || [])
    .filter((block) => block?.bbox && isSpaceLabel(block.text))
    // A read too uncertain to trust is not used to name a room (it stays available for the legend).
    .filter((block) => !Number.isFinite(block.confidence) || block.confidence >= LABEL_CONFIDENCE_FLOOR)
    .filter((block) => !excludeRegions.some((rect) => rectContains(rect, centreOf(block.bbox))))
    .filter((block) => (region ? rectContains(region, centreOf(block.bbox)) : true))
    .map((block) => ({
      text: String(block.text).trim(),
      bbox: block.bbox,
      centre: centreOf(block.bbox),
      confidence: Number.isFinite(block.confidence) ? block.confidence : 0.8,
    }));

  return faces.length > 0
    ? fromFaces(labels, faces, knowledge)
    : fromLabelCells(labels, region);
}

// --- path 1: real closed faces ---------------------------------------------

function fromFaces(labels, faces, knowledge) {
  // Geometry decides which room each label names: OCR coordinates in, traced room polygons in,
  // one scored assignment out. The model is never consulted here — a label goes to the nearest
  // room whose walls enclose it, never to a room a language model guessed.
  const assignment = assignLabelsToFaces(labels, faces);
  const claimed = new Set(assignment.map((a) => a.face));

  const proposals = [];
  for (const { label, face, contained, uncertain } of assignment) {
    // A label ENCLOSED by the room's walls is the strongest evidence the pipeline can produce
    // without a human. A label matched by PROXIMITY (its centre fell just outside a traced wall)
    // is real too, but less certain — so it is banded lower and flagged for a second look, which
    // is the only thing a model is asked to validate.
    const base = contained ? 0.6 : 0.45;
    proposals.push({
      label: label.text,
      points: face.points,
      // Still bounded so it enters the review queue as "medium/high", never as an automatic fact.
      confidence: clampConfidence(base + 0.25 * label.confidence - (uncertain ? 0.1 : 0)),
      // How well OCR read the label that named this room — a SEPARATE signal from the shape, so
      // the review UI can show text certainty and boundary certainty apart (TASK 10).
      ocrConfidence: label.confidence,
      contained,
      source: 'geometry',
      labelBox: label.bbox,
      holes: face.holes || [],
      reasoning: contained
        ? `The label "${label.text}" sits inside a closed region traced from the drawing's wall lines.`
        : `The label "${label.text}" is nearest to this traced region — its centre fell just outside ` +
          'the wall, so confirm the boundary before approving it.',
    });
  }

  // Closed regions nobody named. These are real spaces — an unlabelled cupboard, a riser, a
  // corridor segment — and TASK 8 explicitly requires them, so they are proposed with a
  // generated name and a lower confidence because there is no text to classify them by.
  let unnamed = 0;
  for (const face of faces) {
    if (claimed.has(face)) continue;
    unnamed++;
    proposals.push({
      label: `Space ${unnamed}`,
      points: face.points,
      confidence: 0.45,
      source: 'geometry-unlabelled',
      labelBox: null,
      holes: face.holes || [],
      reasoning: 'A closed region with no text label inside it — the boundary is measured, the name is not.',
    });
  }

  // Knowledge may instruct that the external perimeter is what matters; ordering by area keeps
  // the biggest, most important spaces at the top of the review list either way.
  void knowledge;
  return proposals.sort((a, b) => polygonArea(b.points) - polygonArea(a.points));
}

// --- path 2: no geometry, estimate a cell per label -------------------------

/**
 * Give each label a rectangle bounded by the midpoints to its nearest neighbours on each side,
 * clipped to the analysed region. Crude on purpose: it produces a *starting shape* the user
 * drags into place, and its confidence says exactly that.
 */
function fromLabelCells(labels, region) {
  const bounds = region || { x: 0, y: 0, width: 1, height: 1 };
  if (labels.length === 0) return [];

  return labels
    .map((label) => {
      const { centre } = label;

      // Nearest neighbour on each side, in each axis.
      let left = bounds.x;
      let right = bounds.x + bounds.width;
      let top = bounds.y;
      let bottom = bounds.y + bounds.height;

      for (const other of labels) {
        if (other === label) continue;
        const dx = other.centre.x - centre.x;
        const dy = other.centre.y - centre.y;
        // Only treat a neighbour as bounding this cell on the axis it is actually offset along.
        if (Math.abs(dx) > Math.abs(dy)) {
          const mid = (centre.x + other.centre.x) / 2;
          if (dx < 0 && mid > left) left = mid;
          if (dx > 0 && mid < right) right = mid;
        } else {
          const mid = (centre.y + other.centre.y) / 2;
          if (dy < 0 && mid > top) top = mid;
          if (dy > 0 && mid < bottom) bottom = mid;
        }
      }

      // Inset so adjacent cells don't share an edge — the user sees distinct shapes to adjust.
      const inset = 0.004;
      const points = round([
        clamp01({ x: left + inset, y: top + inset }),
        clamp01({ x: right - inset, y: top + inset }),
        clamp01({ x: right - inset, y: bottom - inset }),
        clamp01({ x: left + inset, y: bottom - inset }),
      ]);

      return {
        label: label.text,
        points,
        // Deliberately in the LOW/MEDIUM band: this is an estimate from a text position, not a
        // traced boundary. TASK 14 then forces explicit approval.
        confidence: clampConfidence(0.35 + 0.15 * label.confidence),
        ocrConfidence: label.confidence,
        source: 'label-cell',
        labelBox: label.bbox,
        holes: [],
        reasoning:
          `Estimated from the position of the label "${label.text}" — no wall geometry was ` +
          'available for this page. Reshape the boundary before approving.',
      };
    })
    .filter((proposal) => polygonArea(proposal.points) > 0.0005)
    .sort((a, b) => polygonArea(b.points) - polygonArea(a.points));
}

// --- geometric label ↔ room matching ----------------------------------------

// A rival face within this score of the winner makes a match AMBIGUOUS — two rooms enclose the
// label almost equally well — which is exactly the kind of match worth validating.
const AMBIGUITY_MARGIN = 0.15;

/**
 * Assign each label to the single room polygon it belongs to, using geometry alone.
 *
 * Every plausible (label, face) pairing is scored; the assignment is then greedy, best score
 * first, each label and each face taken at most once. That global step is what stops two labels
 * claiming one room and stops a label jumping to a neighbour: the better-enclosed label wins the
 * room, the other takes its own next-best. Pure and deterministic — a re-run is byte-identical.
 *
 * @returns {Array<{ label, face, contained: boolean, uncertain: boolean }>}
 */
function assignLabelsToFaces(labels, faces) {
  const pairs = [];
  for (let li = 0; li < labels.length; li++) {
    for (let fi = 0; fi < faces.length; fi++) {
      const scored = scoreLabelFace(labels[li], faces[fi]);
      if (scored.candidate) pairs.push({ li, fi, score: scored.score, contained: scored.contained });
    }
  }

  // A label is uncertain when a second room scored almost as well as the room it was given.
  const scoresByLabel = new Map();
  for (const pair of pairs) {
    const list = scoresByLabel.get(pair.li) || [];
    list.push(pair.score);
    scoresByLabel.set(pair.li, list);
  }
  const ambiguous = new Set();
  for (const [li, scores] of scoresByLabel) {
    if (scores.length < 2) continue;
    const [best, second] = [...scores].sort((a, b) => b - a);
    if (best - second < AMBIGUITY_MARGIN) ambiguous.add(li);
  }

  pairs.sort((a, b) => b.score - a.score || a.li - b.li || a.fi - b.fi);

  const takenLabel = new Set();
  const takenFace = new Set();
  const out = [];
  for (const pair of pairs) {
    if (takenLabel.has(pair.li) || takenFace.has(pair.fi)) continue;
    takenLabel.add(pair.li);
    takenFace.add(pair.fi);
    out.push({
      label: labels[pair.li],
      face: faces[pair.fi],
      contained: pair.contained,
      // Matched by proximity, or with a close rival room → hand it on for validation.
      uncertain: !pair.contained || ambiguous.has(pair.li),
    });
  }
  return out;
}

/**
 * Score how well a room polygon owns a label, on four geometric signals the requirement names:
 * wall enclosure (does the label sit inside the traced walls), label position (how much of the
 * label's box is inside), room center (how close the label is to the room's centroid), and a
 * gentle nudge toward the tighter enclosing room. Enclosure dominates, so any enclosed room beats
 * any un-enclosed one; a label just outside a wall still attaches to its nearest room rather than
 * being dropped.
 */
function scoreLabelFace(label, face) {
  const poly = face.points;
  const holes = face.holes || [];
  const inHole = (point) => holes.some((hole) => pointInPolygon(point, hole));
  const contained = !inHole(label.centre) && pointInPolygon(label.centre, poly);

  const centre = face.centroid || centroid(poly);
  const bounds = face.bounds || boundsOf(poly);
  const diagonal = Math.hypot(bounds.width, bounds.height) || 1;

  // Only rooms that enclose the label, or sit right next to it, are candidates — a label deep in
  // one room must not be dragged into a distant one.
  const margin = diagonal * 0.15;
  const near = rectContains(
    { x: bounds.x - margin, y: bounds.y - margin, width: bounds.width + 2 * margin, height: bounds.height + 2 * margin },
    label.centre
  );
  if (!contained && !near) return { candidate: false };

  const centreDistance = distance(label.centre, centre) / diagonal;
  const corners = rectCorners(label.bbox);
  const insideFraction = corners.filter((p) => !inHole(p) && pointInPolygon(p, poly)).length / corners.length;
  const area = Number.isFinite(face.area) ? face.area : polygonArea(poly);

  const score =
    (contained ? 4 : 0) + // wall enclosure — the dominant signal
    insideFraction + // label position: whole box inside beats centre only
    (1 - Math.min(1, centreDistance)) - // room center: closeness of the label to the centroid
    Math.min(0.5, area); // tie-break toward the tighter room (a room inside a plate)
  return { candidate: true, contained, score };
}

// --- helpers ----------------------------------------------------------------

function centreOf(bbox) {
  return { x: bbox.x + bbox.width / 2, y: bbox.y + bbox.height / 2 };
}

function clampConfidence(value) {
  return Math.round(Math.min(0.95, Math.max(0.05, value)) * 100) / 100;
}

export { boundsOf };
export default proposeSpacesFromLabels;

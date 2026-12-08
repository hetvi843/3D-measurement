// ASC 3D Takeoff — proposal post-processing (TASK 1) and measurement-type profiles (TASK 2).
//
// The client's verdict on AI detection was "virtually unusable", and the specific complaints were
// overlapping detections, duplicate overlays, wrong room boundaries and poor polygon tracing.
// Every one of those is a POST-PROCESSING failure, not a model failure — the pipeline was already
// producing the right evidence and then keeping too much of it, in the wrong shape.
//
// So nothing here replaces the AI, the providers, the boundary engine or the classifier. This is
// the pass that runs AFTER them, and it does four things the previous one did not:
//
//   1. REPAIR THE RING       collapse the long collinear runs a traced wall produces, so a room
//                            arrives as the handful of draggable corners a user expects rather
//                            than 200 vertices along one wall.
//   2. REJECT ARTIFACTS      a wall cavity, a hatch strip or a dimension corridor is long and
//                            thin; a room is not. Compactness (4πA/P²) separates them on shape
//                            alone, with no vocabulary and no drawing-specific tuning.
//   3. SUPPRESS DUPLICATES   the old test was bounding-box IoU, which calls an L-shaped room and
//                            the rectangle beside it "the same space" because their BOXES agree.
//                            This measures the real overlap of the polygons.
//   4. DETECT OVERLAPS       two proposals that genuinely share ground are not always duplicates
//                            — sometimes both are real and one is wrong. Those are FLAGGED and
//                            down-ranked for review, never silently deleted: deleting a real
//                            space is a worse failure than showing a doubtful one.
//
// Pure, deterministic, dependency-free — the same input always yields byte-identical output.

import {
  boundsIou,
  boundsOf,
  dedupe,
  ensureClockwise,
  perimeter,
  pointInPolygon,
  polygonArea,
  simplifyCollinear,
} from './primitives.js';

// --- measurement-type profiles (TASK 2) -------------------------------------
//
// ONE pipeline, six behaviours. The measurement type the user is working in changes what a
// "correct" detection IS — a Length takeoff wants the run of a wall, an Area takeoff wants the
// region it encloses — so the type drives the prompt (what to look for), the post-processing
// (what to keep) and the shape handed back (closed ring vs open path).
//
//   closed        does an approved proposal become a polygon (area) or a polyline (length)?
//   minArea       floor as a fraction of the page; below it, an artifact
//   minCompactness  shape gate: 0 disables it (a roof plane or a corridor is legitimately long)
//   target        one line, injected into the prompt — the whole of "measurement-aware prompting"
export const MEASUREMENT_PROFILES = {
  area: {
    key: 'area',
    closed: true,
    minArea: 0.0004,
    minCompactness: 0.12,
    label: 'Area',
    target:
      'Trace every ENCLOSED SPACE as a closed polygon following the walls that bound it. One ' +
      'polygon per space.',
  },
  length: {
    key: 'length',
    closed: false,
    minArea: 0.0002,
    // A wall run, a fence line or a kerb is legitimately long and thin — the shape gate that
    // protects Area measurements would reject exactly what Length is for.
    minCompactness: 0,
    label: 'Length',
    target:
      'Trace the PERIMETER PATHS the user would measure a length along — wall runs, boundary ' +
      'lines, kerbs, fence lines. Return each as an ordered open path following the line work. ' +
      'Do not close a path back to its start unless the run genuinely returns to it.',
  },
  volume: {
    key: 'volume',
    closed: true,
    minArea: 0.0004,
    minCompactness: 0.12,
    label: 'Volume',
    target:
      'Trace every enclosed space that has a VOLUME to measure, as a closed polygon of its floor ' +
      'area. If the drawing states a ceiling height, floor-to-floor height or level for a space, ' +
      'report it in `height` (metres); omit it rather than estimating one.',
  },
  tile: {
    key: 'tile',
    closed: true,
    minArea: 0.0004,
    minCompactness: 0.1,
    label: 'Tile',
    target:
      'Trace the FLOOR REGIONS that would be tiled — bathrooms, kitchens, laundries, entries, ' +
      'balconies and other hard-floor areas. Exclude carpeted and unfinished areas, and exclude ' +
      'fixtures (baths, shower bases, cabinetry) that are not tiled over.',
  },
  paint: {
    key: 'paint',
    closed: true,
    minArea: 0.0003,
    minCompactness: 0.08,
    label: 'Paint',
    target:
      'Trace the WALL REGIONS to be painted. On a floor plan that is each room whose walls are ' +
      'painted, traced at the wall face; on an elevation it is each paintable wall panel. Note ' +
      'openings (doors, windows) inside a region in `holes` so they can be deducted.',
  },
  roofing: {
    key: 'roofing',
    closed: true,
    minArea: 0.0006,
    // A roof plane is often a long rectangle or a triangle — a room-shaped compactness gate
    // would throw away the very thing being measured.
    minCompactness: 0.05,
    label: 'Roofing',
    target:
      'Trace the ROOF BOUNDARIES: the outline of the roof and each distinct roof plane within ' +
      'it, bounded by ridges, hips, valleys, gutters and parapets. Report the plan (projected) ' +
      'outline — the slope allowance is applied separately by the measurement modifier.',
  },
};

export const DEFAULT_PROFILE = MEASUREMENT_PROFILES.area;

export function profileFor(measurementMode) {
  return MEASUREMENT_PROFILES[String(measurementMode || '').toLowerCase()] || DEFAULT_PROFILE;
}

// --- overlap measurement -----------------------------------------------------

// Two rings whose BOXES barely overlap cannot share meaningful area, so the expensive test is
// never reached for the vast majority of pairs on a busy plan.
const BOUNDS_GATE = 0.05;
// Grid resolution for the area-overlap estimate. 48×48 over the shared box resolves an overlap
// to well under a percent — far finer than any threshold below acts on — and is deterministic,
// which a random sample would not be.
const SAMPLES = 48;

/**
 * Intersection-over-union of two POLYGONS (not their bounding boxes).
 *
 * The distinction is the whole point of this function. An L-shaped balcony and the rectangular
 * room tucked into its corner have nearly identical bounding boxes and almost no shared area;
 * bounding-box IoU scores them a duplicate and deletes one. This scores them ~0.1 and keeps both.
 */
export function polygonIou(a, b) {
  if (!a?.length || !b?.length || a.length < 3 || b.length < 3) return 0;
  if (boundsIou(a, b) < BOUNDS_GATE) return 0;

  const ra = boundsOf(a);
  const rb = boundsOf(b);
  const x1 = Math.max(ra.x, rb.x);
  const y1 = Math.max(ra.y, rb.y);
  const x2 = Math.min(ra.x + ra.width, rb.x + rb.width);
  const y2 = Math.min(ra.y + ra.height, rb.y + rb.height);
  const boxWidth = x2 - x1;
  const boxHeight = y2 - y1;
  if (boxWidth <= 0 || boxHeight <= 0) return 0;

  let hits = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const y = y1 + ((i + 0.5) / SAMPLES) * boxHeight;
    for (let j = 0; j < SAMPLES; j++) {
      const point = { x: x1 + ((j + 0.5) / SAMPLES) * boxWidth, y };
      if (pointInPolygon(point, a) && pointInPolygon(point, b)) hits++;
    }
  }

  const intersection = (hits / (SAMPLES * SAMPLES)) * boxWidth * boxHeight;
  const union = polygonArea(a) + polygonArea(b) - intersection;
  return union <= 0 ? 0 : Math.min(1, intersection / union);
}

/** What fraction of `inner`'s area lies inside `outer`. 1 → wholly contained. */
export function containedFraction(inner, outer) {
  if (!inner?.length || !outer?.length || inner.length < 3 || outer.length < 3) return 0;
  const box = boundsOf(inner);
  if (box.width <= 0 || box.height <= 0) return 0;

  let insideInner = 0;
  let insideBoth = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const y = box.y + ((i + 0.5) / SAMPLES) * box.height;
    for (let j = 0; j < SAMPLES; j++) {
      const point = { x: box.x + ((j + 0.5) / SAMPLES) * box.width, y };
      if (!pointInPolygon(point, inner)) continue;
      insideInner++;
      if (pointInPolygon(point, outer)) insideBoth++;
    }
  }
  return insideInner === 0 ? 0 : insideBoth / insideInner;
}

/**
 * Polsby–Popper compactness: 4πA / P². A circle scores 1, a square ~0.79, a 20:1 strip ~0.03.
 *
 * This is the artifact test. A wall cavity, a hatched infill, a dimension corridor and the sliver
 * between two parallel traced lines are all long and thin; a room, a balcony and a garage are
 * not. It keys on shape alone — no keyword list, no per-drawing tuning, nothing to maintain.
 */
export function compactness(points) {
  const p = perimeter(points);
  if (p <= 0) return 0;
  return (4 * Math.PI * polygonArea(points)) / (p * p);
}

/**
 * Repair one ring: drop duplicate vertices, collapse collinear runs, give it a consistent winding.
 *
 * The collinear collapse is the "poor polygon tracing" fix. A wall traced from CAD line work
 * arrives as dozens of points strung along one straight edge; they measure the same area but they
 * are miserable to edit, and they make the overlay look like noise. Collapsing them changes the
 * shape by less than the tolerance while turning a 200-point blob into a 6-corner room.
 */
export function refinePolygon(points, { closed = true, collinearTolerance = 3e-4 } = {}) {
  const cleaned = dedupe((points || []).filter(isFinitePoint), 1e-4);
  if (!closed) return cleaned.length >= 2 ? cleaned : [];
  if (cleaned.length < 3) return [];
  const simplified = simplifyCollinear(cleaned, collinearTolerance);
  return simplified.length >= 3 ? ensureClockwise(simplified) : ensureClockwise(cleaned);
}

// --- the pass ----------------------------------------------------------------

// At/above this, two proposals are the SAME space seen twice — keep the better-evidenced one.
const DUPLICATE_IOU = 0.6;
// Below that, they may still share real ground. The right question is NOT "how similar are
// they?" (IoU) but "how much of one is swallowed by the other?" — two abutting rooms share an
// edge and 0% of their area, while a room a quarter-covered by a balcony is a genuine conflict
// even though its IoU is small. So overlap is measured on the SMALLER proposal.
const OVERLAP_SHARE = 0.15;
// A proposal wholly swallowed by another of similar size is the same space, however different
// their outlines look.
const CONTAINMENT = 0.9;

/** Real traced geometry outranks a model's polygon, which outranks an estimate from a label. */
export function evidenceRank(source) {
  if (!source) return 0;
  if (source.startsWith('geometry')) return 3;
  if (source.startsWith('model:')) return 2;
  if (source === 'label-cell') return 1;
  return 0;
}

/**
 * Clean a set of raw proposals into the set a reviewer should actually see.
 *
 * @param {Array}  spaces               raw proposals ({ label, points, confidence, source, … })
 * @param {object} options
 * @param {object} [options.profile]    the measurement-type profile (TASK 2)
 * @param {number} [options.minConfidence] drop anything below this (0 disables)
 * @returns {{ spaces: Array, stats: object }}
 */
export function postProcessProposals(spaces, { profile = DEFAULT_PROFILE, minConfidence = 0 } = {}) {
  const stats = { input: (spaces || []).length, degenerate: 0, tooSmall: 0, sliver: 0, lowConfidence: 0, duplicates: 0, overlaps: 0 };
  const closed = profile.closed !== false;

  // --- 1. repair + reject ---------------------------------------------------
  const kept = [];
  for (const space of spaces || []) {
    const points = refinePolygon(space.points, { closed });
    if (points.length < (closed ? 3 : 2)) {
      stats.degenerate++;
      continue;
    }

    // An open path encloses nothing, so neither the area floor nor the shape gate applies to it.
    const area = closed ? polygonArea(points) : 0;
    if (closed && area < profile.minArea) {
      stats.tooSmall++;
      continue;
    }

    if (closed && profile.minCompactness > 0 && compactness(points) < profile.minCompactness) {
      stats.sliver++;
      continue;
    }

    if (minConfidence > 0 && Number(space.confidence) < minConfidence) {
      stats.lowConfidence++;
      continue;
    }

    kept.push({ ...space, points, area, closed });
  }

  // Strongest evidence first, then largest. Processing in this order means the proposal that
  // SURVIVES a duplicate pair is the better-evidenced one by construction, rather than whichever
  // happened to be produced first.
  kept.sort((a, b) => evidenceRank(b.source) - evidenceRank(a.source) || b.area - a.area);

  // --- 2. suppress duplicates, flag overlaps --------------------------------
  const out = [];
  for (const candidate of kept) {
    let duplicate = false;

    for (const existing of out) {
      const iou = polygonIou(existing.points, candidate.points);

      // The same space, seen twice — by the geometry engine and by the model, or by two model
      // passes. The one already in `out` outranks it (see the sort), so the candidate goes; its
      // label is salvaged if the survivor has none, because a named room beats an unnamed one.
      const swallowed =
        iou < DUPLICATE_IOU &&
        containedFraction(candidate.points, existing.points) >= CONTAINMENT &&
        candidate.area >= existing.area * 0.5;

      if (iou >= DUPLICATE_IOU || swallowed) {
        duplicate = true;
        stats.duplicates++;
        if (!existing.label && candidate.label) existing.label = candidate.label;
        // Two independent sources agreeing on a boundary IS evidence. The survivor is more
        // credible for having been seen twice, so it is nudged up rather than left unchanged.
        if (existing.source !== candidate.source) {
          existing.confidence = Math.min(0.98, (existing.confidence || 0.5) + 0.05);
          existing.corroborated = true;
        }
        break;
      }

      // Real, partial overlap. Both may be legitimate (a balcony that laps a room boundary) or
      // one may be wrong — that is a judgement only the reviewer can make, so both are kept and
      // the weaker one is marked so it sorts down and reads as "check this".
      //
      // Measured as the share of the SMALLER proposal that is covered, so two abutting rooms
      // (which share an edge and nothing else) are never flagged, while a genuine double-count
      // is — even when the two are very different sizes and their IoU is therefore tiny.
      if (iou > 0) {
        const share = Math.max(
          containedFraction(candidate.points, existing.points),
          containedFraction(existing.points, candidate.points)
        );
        if (share >= OVERLAP_SHARE) {
          stats.overlaps++;
          candidate.overlaps = [...(candidate.overlaps || []), existing.label || 'another proposal'];
          candidate.confidence = Math.max(0.05, (candidate.confidence || 0.5) - 0.15);
        }
      }
    }

    if (!duplicate) out.push(candidate);
  }

  // Annotate the flagged overlaps with a reason the reviewer can act on. Done at the end so the
  // message names every proposal involved, not just the first one found.
  for (const space of out) {
    if (!space.overlaps?.length) continue;
    const names = [...new Set(space.overlaps)];
    space.reasoning =
      `This boundary overlaps ${names.length === 1 ? names[0] : `${names.length} other proposals`}. ` +
      'Both may be correct (spaces can abut or lap), but check which one owns the shared area ' +
      'before approving — approving both double-counts it.' +
      (space.reasoning ? ` ${space.reasoning}` : '');
  }

  stats.output = out.length;
  return { spaces: out, stats };
}

// --- logical grouping (TASK 5) ----------------------------------------------

/**
 * The group a classified proposal belongs to.
 *
 * It reuses the SHARED BUILDING ONTOLOGY that already classifies measurements and assets — the
 * category is the group, the element type is the sub-group. There is deliberately no second
 * taxonomy here: "Garage", "Parking", "Balcony" and "Roof" are element types the tenant has
 * already configured, so a proposal is grouped by what it was classified as, and an unclassified
 * one is honestly grouped as unclassified rather than being guessed into a bucket.
 */
export function groupOf(proposal) {
  if (proposal?.buildingCategoryName) {
    return { key: `cat:${proposal.buildingCategoryId}`, label: proposal.buildingCategoryName };
  }
  if (proposal?.buildingElementName) {
    return { key: `type:${proposal.buildingElementTypeId}`, label: proposal.buildingElementName };
  }
  // Only reached when the ontology could not place it. A model-reported grouping ("Car park",
  // "Roof") is better than nothing here, and it cannot override a real classification because
  // it is never consulted when one exists.
  const detected = String(proposal?.detectedGroup || '').trim();
  if (detected) return { key: `detected:${detected.toLowerCase()}`, label: detected };
  return { key: 'unclassified', label: 'Unclassified' };
}

// --- helpers -----------------------------------------------------------------

function isFinitePoint(p) {
  return p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

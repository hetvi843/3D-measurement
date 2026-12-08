// ASC 3D Takeoff — detailed, element-grouped measurement export model (Priorities 3/5/6/7).
//
// Turns the stored rooms/spaces into a flat, itemised list of MEASUREMENTS — each a named
// building element (from the shared Building Element Types config) with its geometry-derived
// figures AND a per-OBJECT (per-side) breakdown — then groups them by building element type
// with subtotals and a grand total. Single source of truth for the redesigned Export screen
// (table + CSV + JSON) so a third-party quantity surveyor can independently verify every area
// from the raw side lengths. Figures are returned in SI (metres / m² / m³); callers convert.

import { calculateArea } from './calculations.js';
import { pathLengthM, segmentLengthsM } from './geometry.js';
import { elementOf } from './measurementElement.js';
import { isAreaBoundary, isLengthMeasurement, isClosed, isLine } from './measurementKind.js';
import { applyModifier, describeModifier, resolveModifier } from './measurementModifier.js';

function boundingDimsM(points, mpp) {
  if (!Array.isArray(points) || points.length === 0 || !mpp) return { width: 0, length: 0 };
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
  return { width: (maxX - minX) * mpp, length: (maxY - minY) * mpp };
}

// Build the detailed record for ONE measurement (SI units). `is3D` adds height/volume and
// per-object side areas so volume-mode exports carry the extra dimensions the client wants.
//
// Handles both kinds of measurement through the same record shape, so every existing consumer
// (the table, the CSV, the JSON, the sidebar list) keeps working without knowing lines exist:
//   • a closed ring  → area + perimeter, one object per side
//   • an open path   → area 0, totalLength, one object per segment
// A path reports area 0 rather than omitting the field, so any code summing `area` stays
// correct — a wall run genuinely contributes no floor area.
export function measurementDetail(room, m, { mpp, is3D = false, defaultHeight = 0, modifierContext = null } = {}) {
  const element = elementOf(m); // { id, name, color, classification }
  const points = m.points || [];
  const line = isLine(m);
  const closed = isClosed(m);

  // Area is meaningless for an open path — there is no enclosed region to measure.
  const area = !line && mpp ? calculateArea(points, mpp) : 0;
  // Total run: a ring's perimeter or a path's length. One primitive, `closed` is the only
  // difference, so a traced exterior wall and the same wall as part of a room agree exactly.
  const totalLength = mpp ? pathLengthM(points, mpp, closed) : 0;
  const edges = segmentLengthsM(points, mpp, closed);
  const { width, length } = boundingDimsM(points, mpp);
  // Height/volume apply to enclosed spaces. A path has no floor to extrude.
  const solid = is3D && !line;
  const height = solid ? (m.height != null ? Number(m.height) : defaultHeight) || 0 : null;

  // Each edge is an "object" with a verifiable length: a side of a space, or a segment of a
  // wall run. In 3D each also carries the height → side area, so the surveyor can reconstruct
  // the elevation quantities. This is what lets a third party re-add the raw lengths and get
  // the same total — for length measurements as well as areas.
  const objects = edges.map((len, i) => ({
    name: line ? `Segment ${i + 1}` : `Side ${i + 1}`,
    length: len,
    ...(solid ? { height: height || 0, area: len * (height || 0) } : {}),
  }));

  // TASK 6/7 — the shared modifier. Resolved per measurement (its own override, else the
  // workspace default for the mode, else the mode's existing settings), applied to each figure
  // SEPARATELY from the raw one. Nothing above this line is touched by it: `area`, `perimeter`
  // and `volume` remain exactly the measured geometry, which is what makes the export verifiable.
  const modifier = resolveModifier(m, modifierContext || {});
  const adjArea = applyModifier(area, modifier);
  const adjLength = applyModifier(totalLength, modifier);
  const rawVolume = solid ? area * (height || 0) : null;
  const adjVolume = applyModifier(rawVolume, modifier);

  return {
    id: m.id,
    // Name comes from user data; if unnamed, fall back to the building element type (never a
    // hardcoded string) so the row is still identifiable.
    name: m.name || m.roomName || element.name,
    element, // { id, name, color, classification, subtype }
    elementType: element.name,
    classification: element.classification,
    subtype: element.subtype || '',
    // `color` stays the hex the canvas and the PDF draw with; `colorName` is the palette name
    // the spreadsheet prints, derived from that same hex so the two can never disagree (TASK 2).
    color: element.color,
    colorName: element.colorName,
    description: m.description || '',
    notes: m.notes || '',
    measurementType: line ? 'length' : is3D ? 'volume' : 'area',
    isLine: line,
    spaceName: room?.name || '',
    calibrated: !!mpp,
    area,
    // `perimeter` keeps its name and meaning for rings. For a path it carries the total run,
    // so the existing Perimeter column reports a length measurement without a schema change.
    perimeter: totalLength,
    totalLength,
    width,
    length,
    height,
    volume: rawVolume,
    // The modifier and everything derived from it. `adjusted*` sit BESIDE the raw figures, never
    // in place of them — an unmodified measurement reports adjusted === raw, so a consumer that
    // reads only the adjusted column is still correct.
    modifier,
    modifierMultiplier: adjArea.multiplier,
    modifierLabel: describeModifier(modifier),
    adjustedArea: adjArea.adjusted,
    adjustedLength: adjLength.adjusted,
    adjustedVolume: adjVolume.adjusted,
    objectCount: objects.length,
    objects,
    createdAt: m.createdAt || null,
    updatedAt: m.updatedAt || null,
  };
}

// Flatten every space's measurements into detailed records: area boundaries AND length paths.
// Exclusions, tile markers, products and paint overlays are still left out — they are not
// standalone quantities and are accounted for elsewhere.
export function flattenMeasurements(rooms, { is3D = false, defaultHeight = 0, modifierContext = null } = {}) {
  const out = [];
  for (const room of rooms || []) {
    const cal = room?.calibration?.floor;
    const mpp = cal && cal.mmPerPixel ? cal.mmPerPixel / 1000 : null;
    const floor = (room.measurements && room.measurements.floor) || [];
    // Tile settings are per-ROOM, so the modifier context is rebuilt per room — a space with its
    // own waste allowance keeps it instead of inheriting the previous room's.
    const roomContext = modifierContext
      ? { ...modifierContext, tileSettings: room.tileSettings || modifierContext.tileSettings || null }
      : null;
    for (const m of floor) {
      if (!isAreaBoundary(m) && !isLengthMeasurement(m)) continue;
      out.push(measurementDetail(room, m, { mpp, is3D, defaultHeight, modifierContext: roomContext }));
    }
  }
  return out;
}

// `lineLength` / `lineCount` cover open paths only, and are additive: existing readers of
// count/area/perimeter/volume see exactly the numbers they saw before, because a path adds 0
// to area and volume. Length totals are kept apart from `perimeter` deliberately — summing a
// traced wall run into a ring perimeter would double-count anyone who measured both.
// `adjusted*` are carried alongside, never instead of, the raw totals — so a subtotal row can
// show "100 m² → 141 m²" and a reader who ignores the new keys still gets the old numbers.
const zeroTotals = () => ({
  count: 0,
  area: 0,
  perimeter: 0,
  volume: 0,
  lineLength: 0,
  lineCount: 0,
  adjustedArea: 0,
  adjustedVolume: 0,
  adjustedLineLength: 0,
});
function accumulate(acc, d) {
  acc.count += 1;
  acc.area += d.area || 0;
  acc.perimeter += d.perimeter || 0;
  acc.volume += d.volume || 0;
  acc.adjustedArea += d.adjustedArea || 0;
  acc.adjustedVolume += d.adjustedVolume || 0;
  if (d.isLine) {
    acc.lineLength += d.totalLength || 0;
    acc.adjustedLineLength += d.adjustedLength || 0;
    acc.lineCount += 1;
  }
  return acc;
}

// Group detailed measurements by building element type, then by SUBTYPE within each type —
// each level keeps its own subtotal; unrelated element types/subtypes are NEVER merged.
// Returns groups (each with subtype subgroups + a flat items list) + a grand total.
export function groupByElement(details) {
  const groups = new Map();
  for (const d of details) {
    const key = d.element.id;
    if (!groups.has(key)) {
      groups.set(key, {
        elementId: d.element.id,
        elementName: d.element.name,
        classification: d.element.classification,
        color: d.element.color,
        colorName: d.element.colorName,
        items: [],
        subtotal: zeroTotals(),
        _subgroups: new Map(),
      });
    }
    const g = groups.get(key);
    g.items.push(d);
    accumulate(g.subtotal, d);

    const subKey = d.subtype || '—';
    if (!g._subgroups.has(subKey)) {
      g._subgroups.set(subKey, { subtype: d.subtype || '', items: [], subtotal: zeroTotals() });
    }
    const sg = g._subgroups.get(subKey);
    sg.items.push(d);
    accumulate(sg.subtotal, d);
  }
  const grandTotal = details.reduce((acc, d) => accumulate(acc, d), zeroTotals());
  const ordered = [...groups.values()]
    .map((g) => {
      // Materialize subgroups (sorted; the un-subtyped "—" bucket last).
      const subgroups = [...g._subgroups.values()].sort((a, b) =>
        (a.subtype || '￿').localeCompare(b.subtype || '￿')
      );
      const { _subgroups, ...rest } = g;
      return { ...rest, subgroups };
    })
    .sort((a, b) => a.elementName.localeCompare(b.elementName));
  return { groups: ordered, grandTotal };
}

// One call: rooms → grouped, element-classified, detailed export model.
export function buildDetailedExport(rooms, opts = {}) {
  const details = flattenMeasurements(rooms, opts);
  return { details, ...groupByElement(details) };
}

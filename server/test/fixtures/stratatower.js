// ASC 3D Takeoff — a realistic multi-floor strata drawing set, as test evidence.
//
// This is a FIXTURE, not a mock: it is the same shape of data a real vector PDF produces —
// a page's embedded text (page pixel coordinates, from the PDF text layer) and its line work
// (page-normalized segments, from the PDF's path operators). Everything downstream (OCR
// normalization, legend parsing, the boundary engine, classification, confidence) sees exactly
// what it would see from `pdfVectorService` on a real drawing.
//
// Three sheets of a strata tower, each exercising something that actually breaks naive detection:
//
//   L01  GROUND       lobby, lift shaft, stairs, corridor, plant + electrical rooms, amenity.
//                     Rooms in a ring around a core; the corridor is a long thin U.
//   L05  TYPICAL      four strata lots, each with a BALCONY hanging off the slab edge, plus a
//                     central lift/stair core. An L-SHAPED lot (irregular polygon, 6 vertices).
//                     Two lots share a party wall — a T-junction, not a crossing.
//   B01  PARKING      a basement with a large open bay, a ramp (irregular, 5 vertices), a
//                     lightwell VOID (a hole inside a space), plus stores.
//
// Each sheet carries the legend, a title block, dimension strings, a scale note and a north
// arrow — all of which the pipeline must IGNORE.

const seg = (x1, y1, x2, y2) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });

// A rectangular room's four walls.
const room = (x1, y1, x2, y2) => [
  seg(x1, y1, x2, y1),
  seg(x2, y1, x2, y2),
  seg(x2, y2, x1, y2),
  seg(x1, y2, x1, y1),
];

// An arbitrary closed ring (for the irregular shapes).
const ring = (points) =>
  points.map((point, i) => {
    const next = points[(i + 1) % points.length];
    return seg(point[0], point[1], next[0], next[1]);
  });

export const PAGE = { width: 1600, height: 1100 };

// Text as the PDF text layer delivers it: PAGE PIXEL coordinates.
const px = (x, y, text, w = null) => ({
  text,
  x: x * PAGE.width,
  y: y * PAGE.height,
  width: (w ?? Math.max(0.02, text.length * 0.0075)) * PAGE.width,
  height: 0.014 * PAGE.height,
});

// The legend block, bottom-right of every sheet. A two-column table, which is how legends are
// actually drawn — and the layout a regex over concatenated text silently misses.
const LEGEND_REGION = { x: 0.78, y: 0.06, width: 0.2, height: 0.34 };

const legendRows = [
  ['SL', 'Strata Lot'],
  ['B', 'Balcony'],
  ['P', 'Parking'],
  ['EL', 'Elevator'],
  ['ST', 'Staircase'],
  ['AM', 'Amenity'],
  ['ELEC', 'Electrical Room'],
  ['PL', 'Plant Room'],
  ['CORR', 'Corridor'],
  ['STO', 'Storage'],
];

const legendText = [
  px(0.79, 0.07, 'LEGEND'),
  ...legendRows.flatMap(([abbr, meaning], i) => {
    const y = 0.1 + i * 0.028;
    return [px(0.79, y, abbr, 0.03), px(0.845, y, meaning, 0.1)];
  }),
];

// Noise every sheet carries, and every one of which must be ignored.
const chrome = [
  px(0.06, 0.03, 'SCALE 1:100'),
  px(0.95, 0.95, 'N'),
  px(0.5, 0.03, '24000'),
  px(0.03, 0.5, '18000'),
  px(0.35, 0.955, 'FFL 24.500'),
  px(0.06, 0.955, 'DRAWN BY: J. SMITH'),
  px(0.2, 0.955, 'REV C'),
  px(0.6, 0.03, '3600mm'),
  px(0.72, 0.03, '12.5 m²'),
];

// ---------------------------------------------------------------------------
// L01 — GROUND FLOOR
// A service core with rooms around it, and a U-shaped corridor connecting them.
// ---------------------------------------------------------------------------
export const GROUND = {
  name: 'L01 Ground Floor',
  pageNumber: 1,
  blueprintRegion: { x: 0.04, y: 0.06, width: 0.7, height: 0.85 },
  legendRegion: LEGEND_REGION,
  segments: [
    // outer envelope
    ...room(0.06, 0.08, 0.72, 0.88),
    // service core (centre)
    ...room(0.3, 0.36, 0.46, 0.6),
    // the core is subdivided: lift shaft | stair
    seg(0.38, 0.36, 0.38, 0.6),
    // rooms along the top
    seg(0.06, 0.26, 0.72, 0.26), // corridor's north wall
    seg(0.28, 0.08, 0.28, 0.26), // splits lobby | amenity
    seg(0.5, 0.08, 0.5, 0.26), // splits amenity | plant
    // rooms along the bottom
    seg(0.06, 0.7, 0.72, 0.7),
    seg(0.34, 0.7, 0.34, 0.88), // splits electrical | storage
    // corridor ring: an inner ring around the core, so the corridor is the ring-shaped face
    seg(0.2, 0.26, 0.2, 0.7),
    seg(0.6, 0.26, 0.6, 0.7),
  ],
  text: [
    px(0.14, 0.16, 'LOBBY'),
    px(0.36, 0.16, 'AM'),
    px(0.58, 0.16, 'PL'),
    px(0.33, 0.47, 'EL'),
    px(0.41, 0.47, 'ST'),
    px(0.12, 0.47, 'CORR'),
    px(0.65, 0.47, 'CORR'),
    px(0.18, 0.79, 'ELEC'),
    px(0.5, 0.79, 'STO'),
    ...legendText,
    ...chrome,
  ],
};

// ---------------------------------------------------------------------------
// L05 — TYPICAL RESIDENTIAL FLOOR
// Four strata lots + their balconies + a central core.
// SL 504 is L-SHAPED — an irregular 6-vertex polygon, which is the shape a bounding-box
// approach gets silently, confidently wrong.
// ---------------------------------------------------------------------------
// Expected areas (page-normalized), computed by hand so the test asserts against arithmetic
// rather than against whatever the engine happened to produce:
//   SL 501  0.30 × 0.32                    = 0.0960
//   SL 502  0.30 × 0.32                    = 0.0960
//   SL 503  0.24 × 0.32                    = 0.0768
//   SL 504  (0.24 × 0.32) − (0.10 × 0.14)  = 0.0628   ← the L. A bounding box gives 0.0768 (+22%).
//   CORR    0.60 × 0.08                    = 0.0480
//   EL      0.06 × 0.12                    = 0.0072
//   ST      0.06 × 0.12                    = 0.0072
//   STO     0.12 × 0.20                    = 0.0240
//   B ×3    0.10 × 0.14                    = 0.0140 each
export const TYPICAL = {
  name: 'L05 Typical Floor',
  pageNumber: 5,
  blueprintRegion: { x: 0.0, y: 0.06, width: 0.76, height: 0.85 },
  legendRegion: LEGEND_REGION,
  segments: [
    // slab envelope
    ...room(0.1, 0.12, 0.7, 0.84),

    // the central corridor: a full-width band through the middle of the plate
    seg(0.1, 0.44, 0.7, 0.44),
    seg(0.1, 0.52, 0.7, 0.52),

    // party wall dividing the two lots ABOVE the corridor
    seg(0.4, 0.12, 0.4, 0.44),

    // the service core, hung off the corridor's south wall (so it is part of the same connected
    // component — no nesting here; the GROUND sheet covers the nested case)
    seg(0.34, 0.52, 0.34, 0.64),
    seg(0.34, 0.64, 0.46, 0.64),
    seg(0.46, 0.64, 0.46, 0.52),
    seg(0.4, 0.52, 0.4, 0.64), // lift | stair

    // walls carrying the core's sides down to the slab edge, forming the lower rooms
    seg(0.34, 0.64, 0.34, 0.84),
    seg(0.46, 0.64, 0.46, 0.84),

    // SL 504 (lower-left) is L-SHAPED: a notch is cut out of its bottom-left corner.
    seg(0.1, 0.7, 0.2, 0.7),
    seg(0.2, 0.7, 0.2, 0.84),

    // Balconies, hanging off the slab edge and sharing its wall (a T-junction, not a crossing).
    // They stop short of x = 0.78, where the legend block begins — a legend is drawn beside the
    // plan, not on top of it.
    ...ring([[0.0, 0.16], [0.1, 0.16], [0.1, 0.3], [0.0, 0.3]]), // B off SL 501
    ...ring([[0.7, 0.16], [0.76, 0.16], [0.76, 0.3], [0.7, 0.3]]), // B off SL 502
    ...ring([[0.7, 0.6], [0.76, 0.6], [0.76, 0.74], [0.7, 0.74]]), // B off SL 503
  ],
  text: [
    px(0.2, 0.26, 'SL 501'),
    px(0.52, 0.26, 'SL 502'),
    px(0.55, 0.66, 'SL 503'),
    px(0.15, 0.58, 'SL 504'),
    px(0.2, 0.47, 'CORR'),
    px(0.355, 0.57, 'EL'),
    px(0.415, 0.57, 'ST'),
    px(0.38, 0.76, 'STO'),
    px(0.03, 0.22, 'B'),
    px(0.715, 0.22, 'B'),
    px(0.715, 0.66, 'B'),
    ...legendText,
    ...chrome,
  ],
};

// ---------------------------------------------------------------------------
// B01 — BASEMENT PARKING
// A big open bay with a LIGHTWELL VOID inside it (a hole in a space — the case that silently
// over-measures a floor plate if the engine doesn't model holes), plus an irregular ramp.
// ---------------------------------------------------------------------------
export const BASEMENT = {
  name: 'B01 Basement Parking',
  pageNumber: 0,
  blueprintRegion: { x: 0.04, y: 0.06, width: 0.7, height: 0.85 },
  legendRegion: LEGEND_REGION,
  segments: [
    // envelope
    ...room(0.08, 0.1, 0.7, 0.86),
    // the parking bay occupies most of it; stores are stripped along the bottom
    seg(0.08, 0.68, 0.7, 0.68),
    seg(0.3, 0.68, 0.3, 0.86),
    seg(0.5, 0.68, 0.5, 0.86),
    // a lightwell VOID in the middle of the bay — a separate closed island, i.e. a HOLE
    ...room(0.34, 0.3, 0.46, 0.44),
    // the ramp: a 5-vertex irregular wedge, hung off the envelope's north wall (so it is carved
    // OUT of the bay rather than floating inside it as a second island)
    ...ring([[0.56, 0.1], [0.68, 0.1], [0.68, 0.34], [0.62, 0.42], [0.56, 0.34]]),
  ],
  text: [
    px(0.18, 0.4, 'P'),
    px(0.6, 0.24, 'RAMP'),
    px(0.16, 0.77, 'STO'),
    px(0.38, 0.77, 'STO'),
    px(0.58, 0.77, 'ELEC'),
    ...legendText,
    ...chrome,
  ],
};

export const SHEETS = [GROUND, TYPICAL, BASEMENT];

// The tenant's configured building ontology, exactly as the migrations seed it (global rows),
// including the ALIASES that let "EL"/"Elevator" reach the "Lift" element.
export const ONTOLOGY = {
  categories: [
    { id: 'cat-space', name: 'Space', code: 'space', color: '#3b82f6' },
    { id: 'cat-structure', name: 'Structure', code: 'structure', color: '#64748b' },
    { id: 'cat-services', name: 'Services', code: 'services', color: '#f43f5e' },
  ],
  types: [
    t('t-strata-lot', 'Strata Lot', 'strata-lot', '#6366f1', 'cat-space', ['strata lot', 'sl', 'lot', 'unit']),
    t('t-balcony', 'Balcony', 'balcony', '#0ea5e9', 'cat-space', ['balcony', 'b', 'terrace', 'deck']),
    t('t-parking', 'Parking', 'parking', '#64748b', 'cat-space', ['parking', 'p', 'car park', 'garage']),
    t('t-lift', 'Lift', 'lift', '#8b5cf6', 'cat-services', ['lift', 'elevator', 'el', 'elev']),
    t('t-staircase', 'Staircase', 'staircase', '#eab308', 'cat-space', ['staircase', 'stair', 'stairs', 'st', 'stairwell']),
    t('t-amenity', 'Amenity', 'amenity', '#14b8a6', 'cat-space', ['amenity', 'am', 'amenities', 'recreation']),
    t('t-electrical', 'Electrical Room', 'electrical-room', '#f59e0b', 'cat-services', ['electrical', 'elec', 'switch room', 'meter room']),
    t('t-plant', 'Plant Room', 'plant-room', '#f43f5e', 'cat-services', ['plant room', 'plant', 'pl', 'mechanical room']),
    t('t-corridor', 'Corridor', 'corridor', '#f97316', 'cat-space', ['corridor', 'corr', 'passage', 'circulation']),
    t('t-storage', 'Storage', 'storage', '#a3a3a3', 'cat-space', ['storage', 'sto', 'store', 'storeroom']),
    t('t-lobby', 'Lift Lobby', 'lift-lobby', '#a78bfa', 'cat-space', ['lift lobby', 'lobby', 'elevator lobby']),
    t('t-common', 'Common Area', 'common-area', '#22c55e', 'cat-space', ['common area', 'common', 'common property']),
  ],
  subtypes: [
    { id: 's-exterior', buildingElementTypeId: 't-balcony', name: 'Exterior', code: 'exterior' },
  ],
};

function t(id, name, code, color, buildingCategoryId, aliases) {
  return { id, name, code, color, buildingCategoryId, aliases, active: true };
}

/** The analyse() payload for one sheet, as the client assembles it. */
export function analysisInput(sheet, image, overrides = {}) {
  return {
    image,
    pageSize: PAGE,
    pageNumber: sheet.pageNumber,
    textBlocks: sheet.text,
    segments: sheet.segments,
    blueprintRegion: sheet.blueprintRegion,
    legendRegion: sheet.legendRegion,
    ontology: ONTOLOGY,
    ...overrides,
  };
}

export { LEGEND_REGION, seg, room, ring };

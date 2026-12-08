// ASC 3D Takeoff — measurement units.
//
// The measurement engine normalizes everything internally to millimetres-per-pixel
// (`mmPerPixel`), which is what a calibration stores. This module is the single source of
// truth for converting a user-entered distance in a chosen unit to millimetres and for
// formatting a calibrated length back for display. Keeping the conversion factors here
// removes the fragile ad-hoc feet/inches regex that previously mis-read plain millimetre
// input as feet and produced impossible areas.

// Length units the calibration UI offers. `toMM` converts one unit to millimetres.
export const LENGTH_UNITS = [
  { value: 'mm', label: 'Millimetres (mm)', short: 'mm', toMM: 1 },
  { value: 'cm', label: 'Centimetres (cm)', short: 'cm', toMM: 10 },
  { value: 'm', label: 'Metres (m)', short: 'm', toMM: 1000 },
  { value: 'ft', label: 'Feet (ft)', short: 'ft', toMM: 304.8 },
  { value: 'in', label: 'Inches (in)', short: 'in', toMM: 25.4 },
];

const UNIT_BY_VALUE = Object.fromEntries(LENGTH_UNITS.map((u) => [u.value, u]));

export const DEFAULT_UNIT = 'm';

export function getUnit(value) {
  return UNIT_BY_VALUE[value] || UNIT_BY_VALUE[DEFAULT_UNIT];
}

// Convert a numeric value expressed in `unit` to millimetres.
export function toMM(value, unit) {
  const u = getUnit(unit);
  return Number(value) * u.toMM;
}

// Convert millimetres to `unit`.
export function fromMM(mm, unit) {
  const u = getUnit(unit);
  return Number(mm) / u.toMM;
}

// Format a millimetre length for display in the given unit, e.g. `18.10 m` or `18100 mm`.
// mm/in show no decimals (whole units read cleaner); cm/m/ft show two.
export function formatLength(mm, unit = DEFAULT_UNIT) {
  const u = getUnit(unit);
  const value = fromMM(mm, unit);
  const decimals = u.value === 'mm' || u.value === 'in' ? 0 : 2;
  return `${value.toFixed(decimals)} ${u.short}`;
}

// ---------------------------------------------------------------------------
// Free-form length parsing (Task 1 — calibration input).
//
// The calibration dialog must accept the way real estimators write dimensions:
//   3' 9"   3'-9"   3 ft 9 in   3ft 9in   3.75 ft   45 in   3.5 m   3500 mm   45 cm
// A bare number (e.g. `3.0`) is interpreted in `defaultUnit` (the dropdown). Any explicit
// unit tokens in the string win over the dropdown, and feet+inches combine. Garbage input
// (letters, unknown units, non-positive results) is rejected so a bad scale can't slip in.
// ---------------------------------------------------------------------------

// Token → millimetres. Symbols ' and " are normalised to ft / in before lookup.
const LENGTH_TOKEN_MM = {
  mm: 1, millimeter: 1, millimetre: 1, millimeters: 1, millimetres: 1,
  cm: 10, centimeter: 10, centimetre: 10, centimeters: 10, centimetres: 10,
  m: 1000, meter: 1000, metre: 1000, meters: 1000, metres: 1000,
  ft: 304.8, foot: 304.8, feet: 304.8,
  in: 25.4, inch: 25.4, inches: 25.4,
};

// One "<number><unit?>" chunk. Longer aliases come first so `metres` isn't eaten as `m`.
const LENGTH_CHUNK_RE =
  /(-?\d*\.?\d+)\s*(millimet(?:er|re)s?|centimet(?:er|re)s?|mm|cm|meters?|metres?|foot|feet|ft|inch(?:es)?|in|m|'|")?/g;

// Parse a free-form length string to millimetres.
// Returns { valid, mm, error } — `error` is a short human message when `valid` is false.
export function parseLengthToMM(input, defaultUnit = DEFAULT_UNIT) {
  if (input == null) return { valid: false, mm: 0, error: 'Enter a length' };

  let s = String(input).trim().toLowerCase();
  if (!s) return { valid: false, mm: 0, error: 'Enter a length' };

  // Normalise smart/prime quotes to plain ' and ".
  s = s.replace(/[’′`]/g, "'").replace(/[”″]/g, '"');
  // Feet–inches separator hyphen (3'-9", 3 ft-9 in): treat '-' as a separator, not a sign.
  s = s.replace(/(['"]|ft|feet|foot|in|inch|inches)\s*-\s*(?=[\d.])/g, '$1 ');

  let match;
  let totalMM = 0;
  let count = 0;
  LENGTH_CHUNK_RE.lastIndex = 0;
  while ((match = LENGTH_CHUNK_RE.exec(s)) !== null) {
    if (match[0] === '') {
      LENGTH_CHUNK_RE.lastIndex += 1; // guard against zero-length matches
      continue;
    }
    const num = parseFloat(match[1]);
    if (!Number.isFinite(num)) continue;
    let token = (match[2] || '').trim();
    let mult;
    if (!token) {
      mult = getUnit(defaultUnit).toMM; // bare number → dropdown unit
    } else {
      if (token === "'") token = 'ft';
      else if (token === '"') token = 'in';
      mult = LENGTH_TOKEN_MM[token];
      if (mult == null) continue;
    }
    totalMM += num * mult;
    count += 1;
  }

  if (count === 0) return { valid: false, mm: 0, error: 'Enter a valid length' };

  // Reject anything the parser could not account for (stray letters, unknown units).
  const leftover = s.replace(LENGTH_CHUNK_RE, ' ').replace(/[\s,]+/g, '');
  if (leftover.length > 0) {
    return { valid: false, mm: 0, error: `Unrecognised: “${leftover}”` };
  }
  if (!(totalMM > 0)) return { valid: false, mm: 0, error: 'Length must be greater than 0' };

  return { valid: true, mm: totalMM, error: null };
}

// ---------------------------------------------------------------------------
// Area units (Task 4). Areas are stored internally in m²; the user picks a display unit
// (m² or ft²) that every surface — sidebar, export, reports — honours. Each area unit
// carries the companion linear unit so perimeters/lengths follow the same system.
// ---------------------------------------------------------------------------
export const AREA_UNITS = [
  { value: 'm2', label: 'Square metres (m²)', short: 'm²', fromM2: 1, linearShort: 'm', fromM: 1 },
  {
    value: 'ft2',
    label: 'Square feet (ft²)',
    short: 'ft²',
    fromM2: 10.7639104167,
    linearShort: 'ft',
    fromM: 3.280839895,
  },
];

const AREA_UNIT_BY_VALUE = Object.fromEntries(AREA_UNITS.map((u) => [u.value, u]));
export const DEFAULT_AREA_UNIT = 'm2';

export function getAreaUnit(value) {
  return AREA_UNIT_BY_VALUE[value] || AREA_UNIT_BY_VALUE[DEFAULT_AREA_UNIT];
}

// Convert an internal m² value to the chosen area unit (number only).
export function convertArea(m2, areaUnit = DEFAULT_AREA_UNIT) {
  return (Number(m2) || 0) * getAreaUnit(areaUnit).fromM2;
}

// Convert an internal metres length to the area unit's companion linear unit (number only).
export function convertDistance(m, areaUnit = DEFAULT_AREA_UNIT) {
  return (Number(m) || 0) * getAreaUnit(areaUnit).fromM;
}

// Format an area for display in the chosen unit, e.g. `18.10 m²` or `194.83 ft²`.
export function formatArea(m2, areaUnit = DEFAULT_AREA_UNIT) {
  const u = getAreaUnit(areaUnit);
  return `${convertArea(m2, areaUnit).toFixed(2)} ${u.short}`;
}

// Format a length (perimeter) in the area unit's companion linear unit, e.g. `12.30 m`.
export function formatDistance(m, areaUnit = DEFAULT_AREA_UNIT) {
  const u = getAreaUnit(areaUnit);
  return `${convertDistance(m, areaUnit).toFixed(2)} ${u.linearShort}`;
}

// Format a volume in the chosen unit's system, e.g. `48.60 m³` or `1716 ft³`.
export function formatVolume(m3, areaUnit = DEFAULT_AREA_UNIT) {
  if (areaUnit === 'ft2') {
    const ft3 = (Number(m3) || 0) * 35.3146667215;
    return `${ft3.toFixed(2)} ft³`;
  }
  return `${(Number(m3) || 0).toFixed(2)} m³`;
}

// Format an area (m²) for display. Areas stay in m² across the app (legacy helper).
export function formatAreaM2(m2) {
  return `${(Number(m2) || 0).toFixed(2)} m²`;
}

// Format a volume (m³) for display (legacy helper).
export function formatVolumeM3(m3) {
  return `${(Number(m3) || 0).toFixed(2)} m³`;
}

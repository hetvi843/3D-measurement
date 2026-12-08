// ASC 3D Takeoff — the approved colour palette (TASK 2).
//
// Colours are no longer arbitrary hex values the user types in: they are a small, fixed set of
// NAMED palette entries. A colour is picked by name; the hex is only how that name is drawn.
// This is what makes a printed drawing and a spreadsheet correlate — the export writes "Orange",
// not "#F97316", and the PDF paints the same Orange.
//
// Backward compatibility is total, and deliberate:
//   • Rendering never changes. Every consumer keeps reading the stored `color` hex, so a project
//     saved before this change looks exactly as it did.
//   • Naming is DERIVED from that hex (`matchPaletteColor` → nearest entry), so a legacy colour
//     still exports a name, and the name can never disagree with what was drawn.
//   • New picks additionally store `colorId` + `colorName` (see `colorFields`) so the identifier
//     and display name are persisted, not just inferred.
//
// Hex values are chosen to line up with the colours already used across the app (orange-500 is
// the length-measurement colour, red-500 the exclusion colour, …), so existing measurements land
// on their obvious name instead of drifting to a neighbour.

export const PALETTE = [
  { id: 'red', name: 'Red', hex: '#ef4444' },
  { id: 'blue', name: 'Blue', hex: '#3b82f6' },
  { id: 'green', name: 'Green', hex: '#22c55e' },
  { id: 'yellow', name: 'Yellow', hex: '#eab308' },
  { id: 'orange', name: 'Orange', hex: '#f97316' },
  { id: 'purple', name: 'Purple', hex: '#a855f7' },
  { id: 'grey', name: 'Grey', hex: '#6b7280' },
  { id: 'brown', name: 'Brown', hex: '#92400e' },
  { id: 'black', name: 'Black', hex: '#111827' },
];

// The entry a colour falls back to when nothing is set (and the value the lookup forms seed with).
export const DEFAULT_COLOR = PALETTE.find((c) => c.id === 'grey');

const HEX6 = /^#[0-9a-fA-F]{6}$/;

export const isHexColor = (value) => typeof value === 'string' && HEX6.test(value.trim());

const rgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

/** The palette entry with this id (`'orange'`), or null. */
export function paletteColor(id) {
  if (!id) return null;
  const key = String(id).trim().toLowerCase();
  return PALETTE.find((c) => c.id === key) || null;
}

/**
 * Resolve any stored colour value to a palette entry.
 *
 * An exact palette hex matches its own entry; anything else (a legacy hand-picked hex, an
 * inherited building-element colour) resolves to the visually NEAREST entry, so every colour in
 * the system has a name. Returns null only when the value isn't a colour at all.
 */
export function matchPaletteColor(value) {
  if (!value) return null;
  const byId = paletteColor(value);
  if (byId) return byId;
  if (!isHexColor(value)) return null;
  const hex = value.trim().toLowerCase();
  const exact = PALETTE.find((c) => c.hex === hex);
  if (exact) return exact;
  const [r, g, b] = rgb(hex);
  let best = PALETTE[0];
  let bestDist = Infinity;
  for (const c of PALETTE) {
    const [cr, cg, cb] = rgb(c.hex);
    const dist = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

/**
 * The display name for a colour — what exports and legends print.
 *
 * Derived from the hex that is actually drawn (falling back to a stored name only when the hex
 * is unusable), so a spreadsheet row and the printed drawing can never name the same shape
 * differently. Returns '' for no colour at all.
 */
export function colorNameOf(value, storedName = '') {
  const entry = matchPaletteColor(value);
  if (entry) return entry.name;
  return storedName || '';
}

/**
 * The fields to persist when a user picks a colour: the hex every renderer already reads, plus
 * the palette identifier and display name. Accepts an entry, an id or a hex.
 */
export function colorFields(entryOrValue) {
  const entry =
    entryOrValue && typeof entryOrValue === 'object' && entryOrValue.hex
      ? entryOrValue
      : matchPaletteColor(entryOrValue) || DEFAULT_COLOR;
  return { color: entry.hex, colorId: entry.id, colorName: entry.name };
}

export default PALETTE;

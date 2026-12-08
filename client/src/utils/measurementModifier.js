// ASC 3D Takeoff — the shared measurement modifier (Tasks 6 + 7).
//
// AUDIT FIRST — what already existed, before this file:
//
//   Tile     room.tileSettings   wastePercentage, layout (a pattern factor: stacked 1.0 /
//                                diagonal 1.15 / herringbone 1.20) and tilesPerBox (a purchase
//                                factor) — all consumed by calculateTileRequirements().
//   Roofing  roofingSettings     pitchMultiplier (the slope factor) + wastePercentage.
//   Paint    paintSettings       coats, coverage, door/window deductions.
//   Area / Length / Volume       nothing at all.
//
// So a modifier DID exist — twice, in two different shapes, reachable from two modes only. This
// module is the GENERALISATION of it, not a second system:
//
//   • One shape for all six measurement types: { factor, wastePercent, label }.
//   • The tile and roofing settings remain the source of their own defaults, read here rather
//     than re-entered — so there is one place to configure each, and no duplicate state.
//   • The measurement engines are untouched. calculateTileRequirements() still counts tiles,
//     the roofing table still multiplies by pitch. Nothing below re-implements a calculation.
//   • RAW IS PRESERVED. A modifier never mutates a measured figure; it yields an ADJUSTED value
//     alongside it, so an export can show both and a surveyor can verify the arithmetic.
//
// Resolution order, most specific first:
//
//   measurement.modifier (enabled)  →  the per-measurement override, set in the Inspector
//   modifiers[mode]      (enabled)  →  the workspace default for this measurement type
//   the mode's own settings         →  roofing pitch + waste, tile waste (what already existed)
//   IDENTITY                        →  ×1, i.e. adjusted === raw
//
// Pure and dependency-free, so both the UI and the export model derive the same numbers.

/** The measurement types a modifier can apply to. */
export const MODIFIER_MODES = ['area', 'length', 'volume', 'tile', 'paint', 'roofing'];

/** No adjustment: adjusted === raw. The floor of every resolution. */
export const IDENTITY_MODIFIER = Object.freeze({
  enabled: false,
  factor: 1,
  wastePercent: 0,
  label: '',
  source: 'none',
});

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Coerce anything into a valid modifier. A negative factor or waste is meaningless (it would
 * produce a negative quantity), so both are floored at 0 rather than rejected — a bad keystroke
 * degrades to "no adjustment" instead of corrupting a total.
 */
export function normalizeModifier(input, { source = 'custom' } = {}) {
  if (!input || typeof input !== 'object') return { ...IDENTITY_MODIFIER };
  return {
    enabled: input.enabled !== false,
    factor: Math.max(0, num(input.factor, 1)),
    wastePercent: Math.max(0, num(input.wastePercent, 0)),
    label: String(input.label ?? '').trim(),
    source: input.source || source,
  };
}

/**
 * The single number every adjusted figure is multiplied by.
 *
 * factor × (1 + waste%). The two are kept apart because they mean different things to a
 * surveyor — a 1.41 slope factor is geometry, a 10% waste allowance is procurement — and an
 * export that collapsed them into one number could not explain itself.
 */
export function modifierMultiplier(modifier) {
  const m = normalizeModifier(modifier);
  if (!m.enabled) return 1;
  return m.factor * (1 + m.wastePercent / 100);
}

/** True when this modifier actually changes anything. */
export function isModifierActive(modifier) {
  return modifierMultiplier(modifier) !== 1;
}

/**
 * The default modifier for a measurement type, derived from the settings that ALREADY configure
 * that type. This is the anti-duplication rule made concrete: Roofing's slope and waste are the
 * ones on the Roofing panel, Tile's waste is the one on the Tile panel. Nothing is re-entered.
 */
export function modeModifier(mode, { roofingSettings = null, tileSettings = null } = {}) {
  if (mode === 'roofing') {
    const factor = Math.max(0, num(roofingSettings?.pitchMultiplier, 1));
    const wastePercent = Math.max(0, num(roofingSettings?.wastePercentage, 0));
    return normalizeModifier(
      {
        enabled: factor !== 1 || wastePercent !== 0,
        factor,
        wastePercent,
        label: 'Slope + waste',
      },
      { source: 'roofing-settings' }
    );
  }

  if (mode === 'tile') {
    const wastePercent = Math.max(0, num(tileSettings?.wastePercentage, 0));
    return normalizeModifier(
      { enabled: wastePercent !== 0, factor: 1, wastePercent, label: 'Waste' },
      { source: 'tile-settings' }
    );
  }

  return { ...IDENTITY_MODIFIER };
}

/**
 * Which modifier applies to ONE measurement, following the resolution order above.
 *
 * @param {object} measurement    the stored measurement (may carry `modifier`)
 * @param {object} context
 * @param {string} context.mode              active measurement mode
 * @param {object} [context.modifiers]       workspace defaults, keyed by mode
 * @param {object} [context.roofingSettings]
 * @param {object} [context.tileSettings]
 */
export function resolveModifier(measurement, { mode = 'area', modifiers = null, roofingSettings = null, tileSettings = null } = {}) {
  const own = measurement?.modifier;
  if (own && own.enabled !== false) return normalizeModifier(own, { source: 'measurement' });

  const workspace = modifiers?.[mode];
  if (workspace && workspace.enabled !== false) return normalizeModifier(workspace, { source: 'workspace' });

  return modeModifier(mode, { roofingSettings, tileSettings });
}

/**
 * Apply a modifier to a raw figure.
 *
 * Returns BOTH numbers plus the multiplier that connects them, because "141" is only meaningful
 * next to "100 × 1.41". A null/absent raw value stays null — a length path has no area, and
 * inventing a 0 for it would quietly enter a total.
 */
export function applyModifier(raw, modifier) {
  const multiplier = modifierMultiplier(modifier);
  if (raw === null || raw === undefined) return { raw: null, adjusted: null, multiplier };
  const value = Number(raw) || 0;
  return { raw: value, adjusted: value * multiplier, multiplier };
}

/**
 * A short human description for a table cell or a PDF line: "×1.41", "+10%", "×1.41 +10%", "—".
 * The label, when set, prefixes it — that is what turns a bare number into "Slope ×1.41".
 */
export function describeModifier(modifier) {
  const m = normalizeModifier(modifier);
  if (!m.enabled) return '—';
  const parts = [];
  if (m.factor !== 1) parts.push(`×${round(m.factor, 4)}`);
  if (m.wastePercent !== 0) parts.push(`+${round(m.wastePercent, 2)}%`);
  if (parts.length === 0) return '—';
  return m.label ? `${m.label} ${parts.join(' ')}` : parts.join(' ');
}

function round(value, places) {
  const p = 10 ** places;
  return Math.round(value * p) / p;
}

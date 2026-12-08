// ASC 3D Takeoff — the shared measurement modifier (Tasks 6 + 7).
//
// What these tests pin down, in order of how badly each would hurt if it broke:
//
//   1. RAW IS NEVER MUTATED. A modifier produces an adjusted figure alongside the measured one.
//      If this regresses, every historic export silently changes meaning.
//   2. The resolution order (measurement → workspace → the mode's own settings → identity), which
//      is what makes this ONE system rather than a second copy of tile/roofing waste.
//   3. The client's worked example: 100 m² roof × 1.41 slope = 141 m².

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IDENTITY_MODIFIER,
  applyModifier,
  describeModifier,
  isModifierActive,
  modeModifier,
  modifierMultiplier,
  normalizeModifier,
  resolveModifier,
} from '../src/utils/measurementModifier.js';
import { buildDetailedExport } from '../src/utils/measurementExport.js';

// A 2m × 2m square at 1000 mm/px calibration → 4 m².
const square = (id = 'm1', extra = {}) => ({
  id,
  type: 'polygon',
  points: [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 2 },
    { x: 0, y: 2 },
  ],
  ...extra,
});

const roomWith = (measurements, extra = {}) => ({
  id: 'r1',
  name: 'Room',
  calibration: { floor: { mmPerPixel: 1000 } },
  measurements: { floor: measurements },
  ...extra,
});

test('an identity modifier leaves the figure exactly as measured', () => {
  const { raw, adjusted, multiplier } = applyModifier(100, IDENTITY_MODIFIER);
  assert.equal(raw, 100);
  assert.equal(adjusted, 100);
  assert.equal(multiplier, 1);
  assert.equal(isModifierActive(IDENTITY_MODIFIER), false);
});

test('a disabled modifier is inert even when its factor is set', () => {
  const modifier = { enabled: false, factor: 1.41, wastePercent: 10 };
  assert.equal(modifierMultiplier(modifier), 1);
  assert.equal(applyModifier(100, modifier).adjusted, 100);
});

test("the client's example: 100 m2 roof x 1.41 slope = 141 m2", () => {
  const modifier = { enabled: true, factor: 1.41, wastePercent: 0, label: 'Slope' };
  const { raw, adjusted } = applyModifier(100, modifier);
  assert.equal(raw, 100);
  assert.equal(adjusted, 141);
  assert.equal(describeModifier(modifier), 'Slope ×1.41');
});

test('factor and waste compose multiplicatively and stay separately readable', () => {
  const modifier = { enabled: true, factor: 1.41, wastePercent: 10, label: 'Slope + waste' };
  assert.equal(modifierMultiplier(modifier), 1.41 * 1.1);
  // The two remain distinct in the description — a slope is geometry, waste is procurement.
  assert.equal(describeModifier(modifier), 'Slope + waste ×1.41 +10%');
});

test('a null figure stays null — a length path has no area to adjust', () => {
  const { raw, adjusted } = applyModifier(null, { enabled: true, factor: 2 });
  assert.equal(raw, null);
  assert.equal(adjusted, null);
});

test('garbage input degrades to no adjustment instead of corrupting a total', () => {
  assert.equal(modifierMultiplier(normalizeModifier({ enabled: true, factor: 'abc' })), 1);
  assert.equal(modifierMultiplier({ enabled: true, factor: -5 }), 0); // floored, never negative
  assert.equal(modifierMultiplier(null), 1);
  assert.equal(modifierMultiplier(undefined), 1);
});

// --- resolution order -------------------------------------------------------

test('roofing inherits its EXISTING pitch + waste settings, not a second configuration', () => {
  const modifier = modeModifier('roofing', {
    roofingSettings: { pitchMultiplier: 1.41, wastePercentage: 10 },
  });
  assert.equal(modifier.enabled, true);
  assert.equal(modifier.factor, 1.41);
  assert.equal(modifier.wastePercent, 10);
  assert.equal(modifier.source, 'roofing-settings');
});

test('tile inherits its EXISTING waste percentage', () => {
  const modifier = modeModifier('tile', { tileSettings: { wastePercentage: 15 } });
  assert.equal(modifier.factor, 1);
  assert.equal(modifier.wastePercent, 15);
  assert.equal(modifier.source, 'tile-settings');
});

test('area / length / volume have no inherited modifier — identity', () => {
  for (const mode of ['area', 'length', 'volume', 'paint']) {
    assert.equal(modifierMultiplier(modeModifier(mode, {})), 1, mode);
  }
});

test('a measurement override beats the workspace default, which beats the mode settings', () => {
  const context = {
    mode: 'roofing',
    modifiers: { roofing: { enabled: true, factor: 2, wastePercent: 0 } },
    roofingSettings: { pitchMultiplier: 1.41, wastePercentage: 10 },
  };

  // 3rd: the mode's own settings, when nothing overrides them.
  assert.equal(
    resolveModifier(null, { ...context, modifiers: null }).source,
    'roofing-settings'
  );
  // 2nd: the workspace default.
  assert.equal(resolveModifier(null, context).factor, 2);
  // 1st: this measurement's own override.
  const own = resolveModifier({ modifier: { enabled: true, factor: 3 } }, context);
  assert.equal(own.factor, 3);
  assert.equal(own.source, 'measurement');
});

test('an explicitly disabled measurement modifier falls through, it does not force identity', () => {
  // `enabled: false` on a measurement means "I have no opinion", so the workspace default still
  // applies — otherwise a stray unchecked box would silently drop a project-wide allowance.
  const resolved = resolveModifier(
    { modifier: { enabled: false, factor: 9 } },
    { mode: 'area', modifiers: { area: { enabled: true, factor: 1.5 } } }
  );
  assert.equal(resolved.factor, 1.5);
});

// --- the export model -------------------------------------------------------

test('the detailed export carries raw AND adjusted, and raw is untouched', () => {
  const rooms = [roomWith([square()])];
  const { details, grandTotal } = buildDetailedExport(rooms, {
    modifierContext: { mode: 'area', modifiers: { area: { enabled: true, factor: 1.41 } } },
  });

  assert.equal(details.length, 1);
  const d = details[0];
  assert.equal(d.area, 4); // the measured figure — unchanged
  assert.ok(Math.abs(d.adjustedArea - 5.64) < 1e-9);
  assert.equal(d.modifierMultiplier, 1.41);
  assert.equal(grandTotal.area, 4);
  assert.ok(Math.abs(grandTotal.adjustedArea - 5.64) < 1e-9);
});

test('with no modifier context the export is bit-for-bit what it always was', () => {
  const rooms = [roomWith([square()])];
  const { details, grandTotal } = buildDetailedExport(rooms);
  assert.equal(details[0].area, 4);
  assert.equal(details[0].adjustedArea, 4);
  assert.equal(details[0].modifierMultiplier, 1);
  assert.equal(details[0].modifierLabel, '—');
  assert.equal(grandTotal.adjustedArea, grandTotal.area);
});

test("tile waste is read per ROOM — one space's allowance never leaks into another", () => {
  const rooms = [
    roomWith([square('a')], { id: 'r1', tileSettings: { wastePercentage: 20 } }),
    roomWith([square('b')], { id: 'r2', name: 'Other', tileSettings: { wastePercentage: 0 } }),
  ];
  const { details } = buildDetailedExport(rooms, { modifierContext: { mode: 'tile' } });
  const byId = Object.fromEntries(details.map((d) => [d.id, d]));
  assert.ok(Math.abs(byId.a.adjustedArea - 4.8) < 1e-9); // 4 × 1.20
  assert.equal(byId.b.adjustedArea, 4); // no waste configured for this room
});

test('a length path adjusts its length and contributes no adjusted area', () => {
  const line = {
    id: 'L1',
    type: 'polyline',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
  };
  const { details, grandTotal } = buildDetailedExport([roomWith([line])], {
    modifierContext: { mode: 'length', modifiers: { length: { enabled: true, wastePercent: 10 } } },
  });
  const d = details[0];
  assert.equal(d.area, 0);
  assert.equal(d.adjustedArea, 0);
  assert.ok(Math.abs(d.totalLength - 10) < 1e-9);
  assert.ok(Math.abs(d.adjustedLength - 11) < 1e-9);
  assert.ok(Math.abs(grandTotal.adjustedLineLength - 11) < 1e-9);
});

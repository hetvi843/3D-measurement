// ASC 3D Takeoff — approved colour palette (TASK 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PALETTE,
  paletteColor,
  matchPaletteColor,
  colorNameOf,
  colorFields,
  isHexColor,
} from '../src/utils/colorPalette.js';
import { elementOf, elementFields } from '../src/utils/measurementElement.js';
import { measurementDetail, buildDetailedExport } from '../src/utils/measurementExport.js';

test('the palette is the nine approved colours, each with an id, name and hex', () => {
  assert.deepEqual(
    PALETTE.map((c) => c.name),
    ['Red', 'Blue', 'Green', 'Yellow', 'Orange', 'Purple', 'Grey', 'Brown', 'Black']
  );
  for (const c of PALETTE) {
    assert.ok(c.id && c.name && isHexColor(c.hex), `${c.id} incomplete`);
    assert.equal(paletteColor(c.id), c);
  }
});

test("the client's example maps exactly: #F97316 exports as Orange, not the hex", () => {
  assert.equal(colorNameOf('#F97316'), 'Orange');
  assert.equal(colorNameOf('#f97316'), 'Orange');
});

test('legacy hand-picked hex values still resolve to the nearest palette NAME', () => {
  // Colours saved before the palette existed (defaults used across the app).
  assert.equal(colorNameOf('#94a3b8'), 'Grey'); // old unclassified default
  assert.equal(colorNameOf('#64748b'), 'Grey'); // old lookup default
  assert.equal(colorNameOf('#10b981'), 'Green'); // tile marker green
  assert.equal(colorNameOf('#8b5cf6'), 'Purple'); // product purple
  assert.equal(colorNameOf('#ef4444'), 'Red');
});

test('colorFields persists the identifier and display name alongside the hex', () => {
  assert.deepEqual(colorFields('blue'), { color: '#3b82f6', colorId: 'blue', colorName: 'Blue' });
  // A legacy hex is migrated onto its nearest palette entry the moment it is re-picked.
  assert.deepEqual(colorFields('#94a3b8'), { color: '#6b7280', colorId: 'grey', colorName: 'Grey' });
  // Anything unusable falls back to the default entry rather than producing an unnamed colour.
  assert.equal(colorFields(null).colorName, 'Grey');
});

test('a colour name is DERIVED from the drawn hex, so a stale stored name can never win', () => {
  // The PDF paints `color`; the spreadsheet prints the name. They must describe one colour.
  const m = { color: '#3b82f6', colorName: 'Orange', buildingElementName: 'Balcony' };
  assert.equal(elementOf(m).colorName, 'Blue');
});

test('elementFields inherits the element type colour AND its palette identity', () => {
  const fields = elementFields({ id: 't1', name: 'Door', color: '#f97316' });
  assert.equal(fields.color, '#f97316');
  assert.equal(fields.colorId, 'orange');
  assert.equal(fields.colorName, 'Orange');
});

test('an unclassified measurement still exports a colour name', () => {
  assert.equal(elementOf({}).colorName, 'Grey'); // area default #94a3b8
  assert.equal(elementOf({ type: 'polyline' }).colorName, 'Orange'); // length default #f97316
});

test('export records carry both the hex (for drawing) and the name (for the spreadsheet)', () => {
  const room = {
    name: 'Level 1',
    calibration: { floor: { mmPerPixel: 1000 } },
    measurements: {
      floor: [
        {
          id: 'm1',
          type: 'polygon',
          isRoomBoundary: true,
          points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
          buildingElementTypeId: 'hallway',
          buildingElementName: 'Hallway',
          color: '#f97316',
        },
      ],
    },
  };
  const d = measurementDetail(room, room.measurements.floor[0], { mpp: 1 });
  assert.equal(d.color, '#f97316');
  assert.equal(d.colorName, 'Orange');

  const { groups } = buildDetailedExport([room]);
  assert.equal(groups[0].color, '#f97316');
  assert.equal(groups[0].colorName, 'Orange');
});

test('matchPaletteColor rejects values that are not colours at all', () => {
  assert.equal(matchPaletteColor(''), null);
  assert.equal(matchPaletteColor('not-a-colour'), null);
  assert.equal(matchPaletteColor('#fff'), null); // 3-digit shorthand is not stored anywhere
});

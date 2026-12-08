// ASC 3D Takeoff — legend detection on a whole sheet (the "false legend entries" fix).
//
// The bug: the parser read ordinary drawing text — above all the REVISION TABLE — as legend
// entries, because a revision table is structurally identical to a legend (an aligned column of
// short-code → phrase rows). The fix: detect the ACTUAL legend (by its heading, or the marked
// region), and keep the revision table / title block / schedules OUT.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLegendRows,
  detectLegendRegion,
  findExcludeRegions,
} from '../src/ai/legend/legendParser.js';

const block = (id, text, x, y, w = 0.06, h = 0.02) => ({
  id,
  text,
  confidence: 0.95,
  bbox: { x, y, width: w, height: h },
  pageNumber: 1,
});

test('a REVISION TABLE is not read as a legend', () => {
  const blocks = [
    // The revision block, bottom-right, under its own header. Three aligned rows — exactly the
    // shape that used to slip through the structural gate.
    block('h', 'REVISION', 0.80, 0.86, 0.08),
    block('r1', 'A', 0.80, 0.90, 0.01), block('r1m', 'Issued for construction', 0.83, 0.90, 0.15),
    block('r2', 'B', 0.80, 0.93, 0.01), block('r2m', 'Revised unit layout', 0.83, 0.93, 0.15),
    block('r3', 'C', 0.80, 0.96, 0.01), block('r3m', 'Updated core position', 0.83, 0.96, 0.15),
  ];

  assert.deepEqual(parseLegendRows(blocks), [], 'a revision table is not a legend');
});

test('the TITLE BLOCK is not read as a legend', () => {
  const blocks = [
    block('d', 'DRAWN', 0.80, 0.90, 0.05), block('dm', 'J. Smith', 0.86, 0.90, 0.08),
    block('c', 'CHECKED', 0.80, 0.93, 0.06), block('cm', 'A. Jones', 0.86, 0.93, 0.08),
    block('s', 'SCALE', 0.80, 0.96, 0.05), block('sm', 'As shown', 0.86, 0.96, 0.08),
  ];

  assert.deepEqual(parseLegendRows(blocks), [], 'title-block fields are not legend rows');
});

test('a real legend UNDER ITS HEADING is detected, and a revision table on the same sheet is not', () => {
  const blocks = [
    // The legend, top-right, under a "LEGEND" heading.
    block('lh', 'LEGEND', 0.80, 0.08, 0.06),
    block('a1', 'SL', 0.80, 0.12, 0.02), block('a2', 'Strata Lot', 0.84, 0.12, 0.08),
    block('b1', 'B', 0.80, 0.15, 0.02), block('b2', 'Balcony', 0.84, 0.15, 0.08),
    // The revision table, bottom-right, under its header.
    block('rh', 'REVISIONS', 0.80, 0.88, 0.08),
    block('x1', 'A', 0.80, 0.92, 0.01), block('x2', 'Issued for tender', 0.83, 0.92, 0.15),
    block('y1', 'B', 0.80, 0.95, 0.01), block('y2', 'Revised layout', 0.83, 0.95, 0.15),
  ];

  const map = Object.fromEntries(parseLegendRows(blocks).map((e) => [e.abbreviation, e.meaning]));
  assert.deepEqual(Object.keys(map).sort(), ['B', 'SL'], 'the legend, and only the legend');
  assert.equal(map.SL, 'Strata Lot');
});

test('detectLegendRegion finds the legend from its heading; nothing when there is none', () => {
  const withHeading = [block('lh', 'LEGEND', 0.8, 0.08, 0.06)];
  const region = detectLegendRegion(withHeading);
  assert.ok(region && region.y < 0.1 && region.height > 0.3);

  assert.equal(detectLegendRegion([block('x', 'KITCHEN', 0.2, 0.3)]), null, 'a room label is not a heading');
});

test('findExcludeRegions marks the revision/title bands, not the plan', () => {
  const regions = findExcludeRegions([
    block('r', 'REVISION', 0.8, 0.88, 0.08),
    block('room', 'BEDROOM', 0.3, 0.4, 0.08), // not an exclusion keyword
  ]);
  assert.equal(regions.length, 1, 'only the revision header seeds an exclusion band');
});

test('a genuine legend with no heading and no region is still found (structural fallback preserved)', () => {
  const blocks = [
    block('a1', 'SL', 0.70, 0.10, 0.02), block('a2', 'Strata Lot', 0.76, 0.10, 0.08),
    block('b1', 'B', 0.70, 0.14, 0.02), block('b2', 'Balcony', 0.76, 0.14, 0.08),
    block('c1', 'P', 0.70, 0.18, 0.02), block('c2', 'Parking', 0.76, 0.18, 0.08),
  ];
  const map = Object.fromEntries(parseLegendRows(blocks).map((e) => [e.abbreviation, e.meaning]));
  assert.deepEqual(Object.keys(map).sort(), ['B', 'P', 'SL']);
});

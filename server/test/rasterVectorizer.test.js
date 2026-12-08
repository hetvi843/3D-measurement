// ASC 3D Takeoff — raster vectorization (the answer to "No vector line work available").
//
// The client's complaint was that a page reported no vector line work and simply stopped. The
// fallback below is what replaces that dead end: if the drawing's walls exist only as PIXELS, we
// read the pixels. These tests draw a floor plan into a real PNG — the same way a scanner would
// hand us one — and require the segments back out of it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'zlib';
import { vectorizeRaster, decodePng, binarize, UnsupportedImageError } from '../src/ai/geometry/rasterVectorizer.js';
import { extractBoundaries } from '../src/ai/geometry/boundaryEngine.js';

// --- a real PNG, drawn here --------------------------------------------------

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc;
}

/** An 8-bit greyscale PNG from a pixel buffer (0 = black ink, 255 = white paper). */
function toPng(width, height, pixels) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale

  // Each row is prefixed with its filter byte (0 = none).
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = pixels[y * width + x];
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * A scanned floor plan: two rooms sharing a wall, drawn with 3px black lines on white paper, with
 * the uneven grey a real scanner leaves behind.
 *
 *     ┌───────┬───────┐
 *     │       │       │
 *     └───────┴───────┘
 */
function scannedFloorPlan({ width = 600, height = 400, noise = true } = {}) {
  const pixels = new Uint8Array(width * height).fill(255);

  const ink = (x, y) => {
    if (x >= 0 && x < width && y >= 0 && y < height) pixels[y * width + x] = 20;
  };
  const hLine = (x0, x1, y, thickness = 3) => {
    for (let t = 0; t < thickness; t++) for (let x = x0; x <= x1; x++) ink(x, y + t);
  };
  const vLine = (x, y0, y1, thickness = 3) => {
    for (let t = 0; t < thickness; t++) for (let y = y0; y <= y1; y++) ink(x + t, y);
  };

  // The outer walls.
  hLine(60, 540, 60);
  hLine(60, 540, 340);
  vLine(60, 60, 340);
  vLine(540, 60, 340);
  // The wall between the two rooms.
  vLine(300, 60, 340);

  if (noise) {
    // What a scan actually looks like: paper texture, and a gradient across the sheet. This is
    // exactly what defeats a global threshold, and what the adaptive one is for.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (pixels[i] > 200) {
          const gradient = Math.round((x / width) * 40); // one side of the sheet is darker
          const speckle = (x * 7 + y * 13) % 11; // deterministic "grain" — the test must not flake
          pixels[i] = Math.max(180, 255 - gradient - speckle);
        }
      }
    }
  }

  return toPng(width, height, pixels);
}

// ---------------------------------------------------------------------------

test('the PNG decoder reads a real image (no native dependency, no image library)', () => {
  const image = decodePng(scannedFloorPlan({ noise: false }));

  assert.equal(image.width, 600);
  assert.equal(image.height, 400);
  assert.equal(image.gray.length, 600 * 400);
  assert.ok(image.gray[0] > 200, 'the margin is paper');
  assert.ok(image.gray[61 * 600 + 300] < 60, 'and the wall is ink');
});

test('an unreadable image FAILS with a named error — it does not quietly find no walls', () => {
  assert.throws(() => decodePng(Buffer.from('this is not a png')), UnsupportedImageError);

  // Which the pipeline turns into a warning that says WHICH cause applied. The one outcome that
  // is forbidden is a generic "no line work" with no explanation — that is the bug being fixed.
  try {
    decodePng(Buffer.from('nope'));
  } catch (error) {
    assert.equal(error.code, 'AI_IMAGE_UNSUPPORTED');
  }
});

test('adaptive thresholding survives a scan that a global threshold would ruin', () => {
  const { width, height, gray } = decodePng(scannedFloorPlan());
  const ink = binarize({ width, height, gray });

  // The wall is ink…
  assert.equal(ink[62 * width + 301], 1);
  // …and the darkened, speckled far side of the sheet is still paper. A global threshold at the
  // image's mean would have to choose between losing the walls and keeping the grain.
  assert.equal(ink[200 * width + 595], 0);
});

test('a SCANNED floor plan yields the wall segments it is drawn with', () => {
  const { segments, meta } = vectorizeRaster(scannedFloorPlan());

  assert.equal(meta.engine, 'raster-segmentation');
  assert.ok(segments.length >= 5, `expected the five walls, found ${segments.length}`);

  // Page-normalized, exactly like the PDF-vector path — so nothing downstream can tell which
  // route the geometry took.
  for (const segment of segments) {
    for (const point of [segment.a, segment.b]) {
      assert.ok(point.x >= 0 && point.x <= 1, `x out of range: ${point.x}`);
      assert.ok(point.y >= 0 && point.y <= 1, `y out of range: ${point.y}`);
    }
  }

  // The five walls are found where they were drawn, within a pixel or two of tolerance.
  const near = (value, target, tolerance = 0.02) => Math.abs(value - target) <= tolerance;
  const horizontals = segments.filter((s) => near(s.a.y, s.b.y, 0.001));
  const verticals = segments.filter((s) => near(s.a.x, s.b.x, 0.001));

  assert.ok(horizontals.some((s) => near(s.a.y, 60 / 400)), 'the top wall');
  assert.ok(horizontals.some((s) => near(s.a.y, 340 / 400)), 'the bottom wall');
  assert.ok(verticals.some((s) => near(s.a.x, 60 / 600)), 'the left wall');
  assert.ok(verticals.some((s) => near(s.a.x, 540 / 600)), 'the right wall');
  assert.ok(verticals.some((s) => near(s.a.x, 300 / 600)), 'the wall between the two rooms');
});

test('a 3px-thick wall becomes ONE segment, not three parallel ones', () => {
  const { segments } = vectorizeRaster(scannedFloorPlan({ noise: false }));

  // Every wall in the fixture is drawn 3 pixels thick. Without the parallel-run merge, the
  // boundary engine would receive three lines per wall and trace hairline "rooms" between them.
  const topWall = segments.filter(
    (s) => Math.abs(s.a.y - s.b.y) < 0.001 && Math.abs(s.a.y - 60 / 400) < 0.02
  );
  assert.equal(topWall.length, 1, `the top wall came back as ${topWall.length} segments`);
});

test('THE POINT OF ALL THIS: the boundary engine traces real rooms from a scan', () => {
  // End to end, and this is the assertion that matters. A scanned drawing — no vector data at
  // all, the case that used to produce "No vector line work available for this page" and nothing
  // else — now goes through segmentation into the SAME boundary engine a CAD PDF goes through,
  // and two rooms come out of it.
  const { segments } = vectorizeRaster(scannedFloorPlan());
  const boundaries = extractBoundaries(segments, { excludeRects: [] });

  assert.ok(
    boundaries.regions.length >= 2,
    `the two rooms should be traced from the scan; found ${boundaries.regions.length}`
  );

  // And they are the right size: each room is roughly half the enclosed floor area, not a sliver
  // between two edges of the same wall.
  const areas = boundaries.regions.map((r) => r.area).sort((a, b) => b - a);
  assert.ok(areas[0] > 0.05, 'the larger room is a real room, not an artifact');
  assert.ok(areas[1] > 0.05, 'and so is the second');
});

test('a blank page finds nothing, and says nothing — it does not invent walls', () => {
  const blank = toPng(200, 200, new Uint8Array(200 * 200).fill(255));
  const { segments } = vectorizeRaster(blank);

  assert.equal(segments.length, 0, 'no ink, no walls, no fabrication');
});

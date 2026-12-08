// ASC 3D Takeoff — raster vectorizer (image segmentation for SCANNED drawings).
//
// THE PROBLEM THIS SOLVES. A page reported "No vector line work available for this page" and
// stopped there. That message had three completely different causes hiding behind it:
//
//   1. the drawing is a VECTOR PDF, but it was uploaded before the platform extracted vectors —
//      and the original PDF was not kept, so nothing could ever be recovered. (Fixed elsewhere:
//      takeoff_drawings.sourceFileKey now keeps the source, and vectors can be RE-extracted.)
//   2. the PDF's line work sits inside Form XObjects, which the extractor silently mis-projected.
//      (Fixed in client/src/services/pdfVectorService.js.)
//   3. the drawing genuinely is a RASTER — a scan, or a photo of a plan. There is no vector line
//      work to find, and there never will be. THIS file is the answer to that case.
//
// So: when a page has no vector geometry, we segment the IMAGE instead of giving up. The output
// is the same thing the vector path produces — line segments in page-normalized coordinates —
// which means the existing boundary engine traces rooms from a scan exactly as it does from a
// CAD export. Nothing downstream knows the difference, and the run reports which path it took.
//
// THE METHOD (deliberately classical, deterministic, and dependency-free):
//
//   1. decode        the page raster (PNG — what the client renders pages to) → grayscale
//   2. binarize      adaptive local threshold (Sauvola-style mean/deviation over an integral
//                    image), because a scan has uneven illumination and a global threshold either
//                    eats the thin walls or keeps the paper texture
//   3. run-extract   horizontal and vertical runs of ink, which is what a wall IS on a floor plan:
//                    a long, thin, axis-aligned dark region. Bridge small gaps (a door swing, a
//                    dimension tick, JPEG noise); drop anything too short to be a wall.
//   4. merge         collinear, overlapping runs into single segments
//
// It finds AXIS-ALIGNED walls. That is not a shortcut: architectural floor plans are
// overwhelmingly orthogonal, and a diagonal wall left untraced is a boundary the user reshapes by
// hand — whereas a Hough transform over a noisy scan produces confident garbage. When the geometry
// is uncertain we would rather return less and say so, which is what the confidence band is for.
//
// No image library is used, on purpose: this server ships by copying source onto a volume, so a
// new native dependency (sharp, canvas) is a deploy hazard. PNG is inflate + a per-row filter, and
// zlib is in Node — so the decoder is here, in 80 lines, and it works everywhere the server does.

import { inflateSync } from 'zlib';

const DEFAULTS = {
  // A wall must be at least this fraction of the page long. Below it, we are tracing furniture,
  // hatching and text strokes — which the boundary engine would then happily close into rooms.
  minRunFraction: 0.012,
  // Ink runs interrupted by less than this (a doorway tick, a dimension arrow, a scan artifact)
  // are the same wall. Larger than this and it is a real opening, which must stay open.
  maxGapFraction: 0.004,
  // Window for the adaptive threshold, in pixels. Roughly "how big is a patch of paper".
  window: 25,
  // Sauvola k. Higher = more conservative (less ink). 0.2 is the classical value for documents.
  k: 0.2,
  // Guard: a huge scan at full resolution is downsampled before segmentation. 2000px on the long
  // edge keeps a 1px wall a 1px wall while bounding the work to something interactive.
  maxDimension: 2000,
  maxSegments: 40_000,
};

/**
 * Extract wall-candidate segments from a raster page.
 *
 * @param {Buffer} buffer   the page image (PNG)
 * @param {object} [options]
 * @returns {{ segments: Array<{a:{x,y}, b:{x,y}}>, meta: object }}
 *          segments are PAGE-NORMALIZED (0..1), the same space the vector path emits
 */
export function vectorizeRaster(buffer, options = {}) {
  const settings = { ...DEFAULTS, ...options };
  const started = Date.now();

  const image = decodePng(buffer); // { width, height, gray: Uint8Array }
  const scaled = downsample(image, settings.maxDimension);
  const ink = binarize(scaled, settings);

  const minRun = Math.max(6, Math.round(settings.minRunFraction * Math.max(scaled.width, scaled.height)));
  const maxGap = Math.max(1, Math.round(settings.maxGapFraction * Math.max(scaled.width, scaled.height)));

  const horizontal = extractRuns(ink, scaled.width, scaled.height, 'h', { minRun, maxGap });
  const vertical = extractRuns(ink, scaled.width, scaled.height, 'v', { minRun, maxGap });

  const segments = [...horizontal, ...vertical]
    .slice(0, settings.maxSegments)
    .map((run) => normalizeRun(run, scaled.width, scaled.height));

  return {
    segments,
    meta: {
      engine: 'raster-segmentation',
      width: image.width,
      height: image.height,
      analysedWidth: scaled.width,
      analysedHeight: scaled.height,
      inkRatio: round4(countInk(ink) / ink.length),
      horizontal: horizontal.length,
      vertical: vertical.length,
      minRunPx: minRun,
      maxGapPx: maxGap,
      durationMs: Date.now() - started,
    },
  };
}

// --- 1. PNG decode ----------------------------------------------------------

/**
 * Minimal PNG decoder → grayscale.
 *
 * Handles the colour types a rendered page actually uses (greyscale, RGB, RGBA, and palette),
 * 8 bits per channel, non-interlaced — which is what every canvas `toDataURL('image/png')` and
 * every PDF rasteriser in this pipeline produces. Anything else throws a NAMED error, so the
 * caller reports "this image format cannot be segmented" instead of silently finding no walls.
 */
export function decodePng(buffer) {
  const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (buffer[i] !== SIGNATURE[i]) throw new UnsupportedImageError('Not a PNG image');
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  const idat = [];

  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = Buffer.from(data);
    } else if (type === 'IDAT') {
      idat.push(Buffer.from(data));
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length; // length + type + data + CRC
  }

  if (bitDepth !== 8) throw new UnsupportedImageError(`Unsupported PNG bit depth: ${bitDepth}`);
  if (interlace !== 0) throw new UnsupportedImageError('Interlaced PNGs are not supported');

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new UnsupportedImageError(`Unsupported PNG colour type: ${colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);

  // Undo the per-row filter (PNG spec §9). Each row is prefixed with its filter type and is
  // predicted from the pixel to its left (a) and the row above (b).
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const rowStart = y * stride;
    const prevStart = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const value = raw[pos + x];
      const a = x >= channels ? pixels[rowStart + x - channels] : 0;
      const b = y > 0 ? pixels[prevStart + x] : 0;
      const c = y > 0 && x >= channels ? pixels[prevStart + x - channels] : 0;

      let out;
      switch (filter) {
        case 0: out = value; break;
        case 1: out = value + a; break;
        case 2: out = value + b; break;
        case 3: out = value + ((a + b) >> 1); break;
        case 4: out = value + paeth(a, b, c); break;
        default: throw new UnsupportedImageError(`Unknown PNG row filter: ${filter}`);
      }
      pixels[rowStart + x] = out & 0xff;
    }
    pos += stride;
  }

  // → grayscale. Rec. 601 luma: what the eye (and every OCR engine) treats as brightness.
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    if (colorType === 3) {
      const entry = pixels[i] * 3;
      gray[i] = luma(palette[entry], palette[entry + 1], palette[entry + 2]);
    } else if (colorType === 0) {
      gray[i] = pixels[i];
    } else if (colorType === 4) {
      gray[i] = pixels[i * 2];
    } else {
      const p = i * channels;
      // Composite RGBA onto WHITE. A transparent background is paper, not ink — treating alpha=0
      // as black would turn every margin into a solid wall.
      const alpha = colorType === 6 ? pixels[p + 3] / 255 : 1;
      const value = luma(pixels[p], pixels[p + 1], pixels[p + 2]);
      gray[i] = Math.round(value * alpha + 255 * (1 - alpha));
    }
  }

  return { width, height, gray };
}

export class UnsupportedImageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedImageError';
    this.code = 'AI_IMAGE_UNSUPPORTED';
  }
}

const luma = (r, g, b) => Math.round(0.299 * r + 0.587 * g + 0.114 * b);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

// --- 2. downsample ----------------------------------------------------------

// Box-filter downsample. Averaging (rather than dropping pixels) is what keeps a 1px wall visible
// at half scale: nearest-neighbour would sample the paper next to it half the time and the wall
// would come apart into dashes, which the run extractor would then reject as too short.
function downsample({ width, height, gray }, maxDimension) {
  const longEdge = Math.max(width, height);
  if (longEdge <= maxDimension) return { width, height, gray };

  const factor = Math.ceil(longEdge / maxDimension);
  const outW = Math.floor(width / factor);
  const outH = Math.floor(height / factor);
  const out = new Uint8Array(outW * outH);

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      let sum = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          sum += gray[(y * factor + dy) * width + (x * factor + dx)];
        }
      }
      out[y * outW + x] = Math.round(sum / (factor * factor));
    }
  }
  return { width: outW, height: outH, gray: out };
}

// --- 3. adaptive binarization ----------------------------------------------

/**
 * Sauvola-style local thresholding over an integral image.
 *
 *     T(x,y) = mean * (1 + k * (stddev / 128 - 1))
 *
 * A GLOBAL threshold fails on real scans, and it fails in the worst way: a scan is darker at the
 * spine and lighter at the margin, so one threshold either dissolves the walls on one side of the
 * sheet or keeps the paper grain on the other. The local statistics make the decision per-pixel
 * against its own neighbourhood, which is why faint pencil-weight walls survive and grey paper
 * does not.
 *
 * @returns {Uint8Array} 1 = ink, 0 = paper
 */
export function binarize({ width, height, gray }, { window = 25, k = 0.2 } = {}) {
  const integral = new Float64Array((width + 1) * (height + 1));
  const integralSq = new Float64Array((width + 1) * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    let rowSumSq = 0;
    for (let x = 0; x < width; x++) {
      const value = gray[y * width + x];
      rowSum += value;
      rowSumSq += value * value;
      const i = (y + 1) * (width + 1) + (x + 1);
      integral[i] = integral[i - (width + 1)] + rowSum;
      integralSq[i] = integralSq[i - (width + 1)] + rowSumSq;
    }
  }

  const half = Math.max(1, Math.floor(window / 2));
  const ink = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height - 1, y + half);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width - 1, x + half);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);

      const sum = boxSum(integral, width, x0, y0, x1, y1);
      const sumSq = boxSum(integralSq, width, x0, y0, x1, y1);
      const mean = sum / area;
      const variance = Math.max(0, sumSq / area - mean * mean);
      const stddev = Math.sqrt(variance);

      const threshold = mean * (1 + k * (stddev / 128 - 1));
      ink[y * width + x] = gray[y * width + x] < threshold ? 1 : 0;
    }
  }

  return ink;
}

function boxSum(integral, width, x0, y0, x1, y1) {
  const w = width + 1;
  return (
    integral[(y1 + 1) * w + (x1 + 1)] -
    integral[y0 * w + (x1 + 1)] -
    integral[(y1 + 1) * w + x0] +
    integral[y0 * w + x0]
  );
}

// --- 4. run extraction ------------------------------------------------------

/**
 * Long axis-aligned runs of ink — i.e. walls.
 *
 * Scans each row (or column), accumulating consecutive ink pixels and tolerating gaps up to
 * `maxGap` (a door tick, a dimension line crossing, a speck of scanner noise). A run survives if
 * it is at least `minRun` long, which is what separates a wall from a letter, a hatch stroke, or
 * a piece of furniture.
 */
export function extractRuns(ink, width, height, axis, { minRun, maxGap }) {
  const runs = [];
  const outer = axis === 'h' ? height : width;
  const inner = axis === 'h' ? width : height;
  const at = (o, i) => (axis === 'h' ? ink[o * width + i] : ink[i * width + o]);

  for (let o = 0; o < outer; o++) {
    let start = -1;
    let last = -1;

    for (let i = 0; i < inner; i++) {
      if (at(o, i)) {
        if (start === -1) start = i;
        last = i;
      } else if (start !== -1 && i - last > maxGap) {
        if (last - start + 1 >= minRun) runs.push(makeRun(axis, o, start, last));
        start = -1;
        last = -1;
      }
    }
    if (start !== -1 && last - start + 1 >= minRun) runs.push(makeRun(axis, o, start, last));
  }

  return mergeParallel(runs, axis);
}

const makeRun = (axis, o, from, to) => ({ axis, o, from, to });

/**
 * A wall is several pixels thick, so it produces one run per pixel ROW it occupies — a dozen
 * near-identical parallel segments where the drawing has one wall. Collapse each stack into the
 * single line down its middle: the boundary engine wants a wall, not a hatch of a wall.
 */
function mergeParallel(runs, axis) {
  if (runs.length === 0) return [];
  const sorted = [...runs].sort((a, b) => a.o - b.o || a.from - b.from);
  const merged = [];

  for (const run of sorted) {
    const match = merged.find(
      (candidate) =>
        // Adjacent line (same wall, one pixel deeper) …
        Math.abs(candidate.o - run.o) <= 2 &&
        // … and overlapping along its length, rather than a different wall on a nearby row.
        run.from <= candidate.to &&
        run.to >= candidate.from
    );

    if (match) {
      // Grow the span, and keep the centre line of the thickness we have seen so far.
      match.from = Math.min(match.from, run.from);
      match.to = Math.max(match.to, run.to);
      match.oSum += run.o;
      match.count += 1;
      match.o = match.oSum / match.count;
    } else {
      merged.push({ ...run, oSum: run.o, count: 1 });
    }
  }

  return merged.map((run) => ({ axis, o: run.o, from: run.from, to: run.to }));
}

function normalizeRun({ axis, o, from, to }, width, height) {
  return axis === 'h'
    ? { a: { x: from / width, y: o / height }, b: { x: to / width, y: o / height } }
    : { a: { x: o / width, y: from / height }, b: { x: o / width, y: to / height } };
}

const countInk = (ink) => ink.reduce((total, value) => total + value, 0);
const round4 = (value) => Math.round(value * 10_000) / 10_000;

export default vectorizeRaster;

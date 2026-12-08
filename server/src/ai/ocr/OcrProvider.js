// ASC 3D Takeoff — OcrProvider: the one interface every text-recognition engine implements.
//
// TASK 3 requires the OCR engine to expose, for every page: text, bounding boxes, coordinates
// and confidence. That contract is defined HERE, once, and every engine — Tesseract, Google
// Vision, Azure Vision, OpenAI Vision, or the PDF text layer — is normalized into it. Nothing
// downstream (legend detection, the prompt engine, the boundary engine's text-exclusion
// filter) knows or cares which engine produced the blocks.
//
// ---------------------------------------------------------------------------
// OcrResult
//   {
//     engine:     string                  which engine actually ran
//     page:       number                  1-based page number
//     width:      number                  source raster width in pixels
//     height:     number                  source raster height in pixels
//     blocks:     OcrBlock[]
//     durationMs: number
//     warnings:   string[]
//   }
//
// OcrBlock
//   {
//     id:         string
//     text:       string
//     confidence: number                  0..1
//     bbox:       { x, y, width, height } NORMALIZED to 0..1 of the page
//     pixelBbox:  { x, y, width, height } original pixel coordinates
//     polygon?:   Array<{x,y}>            normalized, when the engine returns a rotated quad
//     pageNumber: number
//   }
//
// Coordinates are normalized because every other stage (boundary engine, proposals, the canvas
// overlay) works in normalized space — a page can be re-rendered at any raster scale and the
// analysis still lines up exactly.
// ---------------------------------------------------------------------------

import { AiNotConfiguredError, AiTimeoutError } from '../ai.errors.js';

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new AiTimeoutError(`${message} (${ms}ms)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export class OcrProvider {
  constructor(name, config, { fetchImpl } = {}) {
    this.name = name;
    this.config = config;
    this.fetchImpl = fetchImpl || globalThis.fetch;
  }

  /** Whether this engine can run right now (credentials present, optional package installed). */
  // eslint-disable-next-line class-methods-use-this
  async isAvailable() {
    return false;
  }

  /**
   * Which raster this engine's coordinates are relative to.
   *
   *   'image' — the raster it was handed, which may be a CROP of the page (every engine that
   *             actually looks at pixels)
   *   'page'  — the whole page, regardless of what raster was sent (the PDF text layer, whose
   *             coordinates come from the document, not from an image)
   *
   * The pipeline uses this to reproject 'image' coordinates back into page space. Getting it
   * wrong would silently offset every boundary on a cropped analysis, so it is explicit.
   */
  // eslint-disable-next-line class-methods-use-this
  get coordinateSpace() {
    return 'image';
  }

  /**
   * @param {object} input
   * @param {{ mime, base64, buffer, width, height }} input.image  from prepareImage()
   * @param {{ width, height }} [input.pageSize] the full page's pixel size
   * @param {number} input.pageNumber
   * @returns {Promise<object>} OcrResult
   */
  async recognize(input) {
    if (!(await this.isAvailable())) {
      throw new AiNotConfiguredError(
        `The "${this.name}" OCR engine is selected but not available. Configure it (see ` +
          `.env.example) or set OCR_PROVIDER to an engine that is.`,
        { details: { engine: this.name } }
      );
    }
    const started = Date.now();
    // OCR of a full-size architectural raster is genuinely slow, and it gets its own budget
    // (separate from the LLM's) so a pathological scan can't hang the analysis request forever.
    const raw = await withTimeout(
      this.run(input),
      this.config.ocr?.timeoutMs ?? 180_000,
      `The "${this.name}" OCR engine did not finish in time`
    );

    const space = this.coordinateSpace;
    const reference = space === 'page' && input.pageSize ? input.pageSize : input.image;

    return normalizeOcrResult({
      engine: this.name,
      page: input.pageNumber ?? 1,
      width: reference.width,
      height: reference.height,
      coordinateSpace: space,
      durationMs: Date.now() - started,
      ...raw,
    });
  }

  /** Engine call. Returns { blocks, warnings? } with PIXEL bboxes. */
  // eslint-disable-next-line class-methods-use-this, no-unused-vars
  async run(_input) {
    throw new AiNotConfiguredError('run() is not implemented for this OCR engine');
  }
}

/**
 * Normalize an engine's raw output into the OcrResult contract: stable ids, 0..1 coordinates,
 * confidences clamped into 0..1, empty text dropped.
 *
 * Low-confidence blocks are KEPT (and flagged), never silently discarded — a legend row the
 * engine was unsure about is exactly the row the user most needs to see and correct.
 */
export function normalizeOcrResult(result) {
  const width = result.width || 1;
  const height = result.height || 1;
  const page = result.page ?? 1;

  const blocks = (result.blocks || [])
    .map((block, index) => {
      // Newlines and tabs are noise and are flattened. Runs of SPACES are NOT: a wide gap
      // between two words is exactly what separates a legend key from its meaning when an engine
      // emits the row as one string ("P    PARKING"). Collapsing it to a single space throws that
      // signal away and the row becomes unreadable. Runs are capped at two, which is all the
      // parser needs.
      const text = String(block.text ?? '')
        .replace(/[\r\n\t\f\v]+/g, ' ')
        .replace(/ {3,}/g, '  ')
        .trim();
      if (!text) return null;

      const pixelBbox = block.pixelBbox || block.bbox || null;
      if (!pixelBbox || !Number.isFinite(pixelBbox.width) || !Number.isFinite(pixelBbox.height)) {
        return null;
      }

      const normalized = {
        x: pixelBbox.x / width,
        y: pixelBbox.y / height,
        width: pixelBbox.width / width,
        height: pixelBbox.height / height,
      };

      return {
        id: block.id || `${result.engine}-${page}-${index}`,
        text,
        confidence: clamp01(block.confidence),
        bbox: normalized,
        pixelBbox,
        polygon: block.polygon
          ? block.polygon.map((p) => ({ x: p.x / width, y: p.y / height }))
          : undefined,
        pageNumber: page,
      };
    })
    .filter(Boolean);

  return {
    engine: result.engine,
    page,
    width,
    height,
    coordinateSpace: result.coordinateSpace || 'image',
    blocks: dedupeBlocks(blocks),
    durationMs: result.durationMs ?? 0,
    warnings: result.warnings || [],
  };
}

/**
 * Drop DUPLICATE reads: the SAME text at the SAME place, reported twice. This happens when a PDF
 * text layer emits a glyph run and its shadow, or when an engine double-reports a label — and a
 * duplicate label would be assigned to a room twice, or inflate a legend. Two identical labels at
 * DIFFERENT places (two balconies both "B") are NOT duplicates: only a real bbox overlap is.
 */
function dedupeBlocks(blocks) {
  const kept = [];
  for (const block of blocks) {
    const duplicate = kept.find((other) => other.text === block.text && boxOverlap(other.bbox, block.bbox) >= 0.6);
    if (!duplicate) {
      kept.push(block);
    } else if (block.confidence > duplicate.confidence) {
      Object.assign(duplicate, block); // keep the more confident reading of the same text
    }
  }
  return kept;
}

/** Intersection-over-union of two normalized boxes. */
function boxOverlap(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.width * a.height + b.width * b.height - inter;
  return union <= 0 ? 0 : inter / union;
}

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0.8; // an engine that reports no confidence is treated as "likely"
  if (n > 1) return Math.min(1, n / 100); // engines that report 0..100
  return Math.min(1, Math.max(0, n));
}

export default OcrProvider;

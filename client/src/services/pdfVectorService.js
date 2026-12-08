// ASC 3D Takeoff — vector extraction from a PDF page (the AI pipeline's best input).
//
// A blueprint exported from CAD is a VECTOR document. It already contains, exactly:
//   • its text, with glyph positions          → no OCR needed, and no OCR error
//   • its line work, as path geometry         → no edge detection needed, and no guessing
//
// Rasterising that to a PNG and then asking a vision model to infer it back is throwing away
// the answer and paying to approximate it. So before any AI runs, we read what the file already
// says: `extractTextLayer` gives the OCR stage exact text blocks, and `extractWallSegments`
// gives the boundary engine real wall lines to trace closed rooms from.
//
// This is what lets the whole pipeline produce genuinely correct boundaries with no API key.
// For SCANNED drawings (a raster with no vector content) both return empty, the server falls
// back to an OCR engine and label-estimated boundaries, and it says so — see the OCR registry.
//
// Everything is best-effort: a malformed page, an unusual operator or a pdf.js version change
// degrades to "no vector data", never to a thrown error that breaks the upload.

import * as pdfjsLib from 'pdfjs-dist';

const { OPS, Util } = pdfjsLib;

/**
 * A viewport whose raster is EXACTLY `targetWidth` px wide.
 *
 * Critical for alignment: pdfService renders pages at a clamped scale, and the measurements are
 * drawn on that raster. Deriving the scale from the stored image width (rather than assuming the
 * nominal one) guarantees the coordinates we extract land on the same pixels the user measures
 * on — otherwise every AI boundary would be offset by the clamp factor.
 */
function alignedViewport(page, targetWidth) {
  const base = page.getViewport({ scale: 1 });
  const scale = targetWidth && base.width ? targetWidth / base.width : 1;
  return page.getViewport({ scale });
}

/**
 * The page's embedded text, in the raster's PIXEL coordinates.
 *
 * @returns {Promise<Array<{ text, x, y, width, height }>>} empty for a scanned page
 */
export async function extractTextLayer(pdf, pageNumber, targetWidth) {
  try {
    const page = await pdf.getPage(pageNumber);
    const viewport = alignedViewport(page, targetWidth);
    const content = await page.getTextContent();

    return (content.items || [])
      .filter((item) => typeof item.str === 'string' && item.str.trim() !== '')
      .map((item) => {
        // item.transform is the glyph run's matrix in TEXT space; composing it with the
        // viewport transform puts it in canvas space.
        const m = Util.transform(viewport.transform, item.transform);
        const height = Math.hypot(m[2], m[3]) || Math.abs(m[3]) || 10;
        const width = (item.width || 0) * viewport.scale;
        return {
          text: item.str,
          x: m[4],
          // m[5] is the BASELINE. The box the rest of the pipeline wants starts at the top.
          y: m[5] - height,
          width,
          height,
        };
      })
      .filter((block) => block.width > 0 && block.height > 0);
  } catch (error) {
    console.warn('[pdfVector] text layer unavailable:', error?.message);
    return [];
  }
}

/**
 * The page's line work as segments, NORMALIZED to 0..1 of the page.
 *
 * Walks the page's operator list, tracks the transform stack, and flattens every path into
 * straight segments. Curves are approximated by their endpoints — a blueprint's walls are
 * straight, and a curved wall traced as a chord is still a usable boundary the user can adjust.
 *
 * @returns {Promise<Array<{ a: {x,y}, b: {x,y} }>>} empty for a scanned page
 */
export async function extractWallSegments(pdf, pageNumber, targetWidth, options = {}) {
  const { maxSegments = 60_000 } = options;

  try {
    const page = await pdf.getPage(pageNumber);
    const viewport = alignedViewport(page, targetWidth);
    const operatorList = await page.getOperatorList();

    const width = viewport.width;
    const height = viewport.height;
    if (!width || !height) return [];

    const segments = [];
    // The current transformation matrix, and the save/restore stack that goes with it.
    let ctm = viewport.transform;
    const stack = [];

    // Map a point from the current user space into normalized page space.
    const project = (x, y) => {
      const p = Util.applyTransform([x, y], ctm);
      return { x: p[0] / width, y: p[1] / height };
    };

    for (let i = 0; i < operatorList.fnArray.length; i++) {
      const fn = operatorList.fnArray[i];
      const args = operatorList.argsArray[i];

      if (fn === OPS.save) {
        stack.push(ctm);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() || viewport.transform;
      } else if (fn === OPS.transform) {
        ctm = Util.transform(ctm, args);
      } else if (fn === OPS.paintFormXObjectBegin) {
        // ── THE BUG THAT LOST THE LINE WORK ON REAL CAD DRAWINGS ──────────────
        // A Form XObject is a reusable content stream with its OWN matrix, and pdf.js inlines it
        // into the operator list between paintFormXObjectBegin/End rather than emitting a
        // save+transform pair. Nearly every CAD exporter (and every PDF assembled from sheets)
        // nests the drawing inside one.
        //
        // Ignoring the op meant the form's contents were projected with the PAGE's matrix instead
        // of the form's own — so the segments were not missing, they were WRONG: scaled and
        // offset, usually far enough to land outside the page and be discarded. Which is why a
        // perfectly good vector drawing reported "no vector line work available".
        //
        // The canvas backend treats this as save + transform, so we do exactly that.
        stack.push(ctm);
        const matrix = args?.[0];
        if (Array.isArray(matrix) && matrix.length === 6) ctm = Util.transform(ctm, matrix);
      } else if (fn === OPS.paintFormXObjectEnd) {
        ctm = stack.pop() || viewport.transform;
      } else if (fn === OPS.constructPath) {
        // pdf.js v4 passes [ops, coords] (and sometimes a third minMax element).
        const [pathOps, coords] = args;
        if (!pathOps || !coords) continue;
        flattenPath(pathOps, coords, project, segments, maxSegments);
      }

      if (segments.length >= maxSegments) break;
    }

    return segments;
  } catch (error) {
    console.warn('[pdfVector] line work unavailable:', error?.message);
    return [];
  }
}

// Turn one path's op/coord stream into straight segments.
function flattenPath(pathOps, coords, project, out, maxSegments) {
  let cursor = 0; // index into coords
  let current = null; // current point (normalized)
  let start = null; // subpath start, for closePath

  const push = (a, b) => {
    if (!a || !b) return;
    if (a.x === b.x && a.y === b.y) return; // zero-length
    if (out.length < maxSegments) out.push({ a, b });
  };

  for (const op of pathOps) {
    switch (op) {
      case OPS.moveTo: {
        current = project(coords[cursor], coords[cursor + 1]);
        start = current;
        cursor += 2;
        break;
      }
      case OPS.lineTo: {
        const next = project(coords[cursor], coords[cursor + 1]);
        push(current, next);
        current = next;
        cursor += 2;
        break;
      }
      // Curves: approximate by the chord to the endpoint. A blueprint's walls are straight; a
      // curved one becomes a straight boundary the user can reshape, which is far better than
      // dropping it and leaving the room open.
      case OPS.curveTo: {
        const next = project(coords[cursor + 4], coords[cursor + 5]);
        push(current, next);
        current = next;
        cursor += 6;
        break;
      }
      case OPS.curveTo2:
      case OPS.curveTo3: {
        const next = project(coords[cursor + 2], coords[cursor + 3]);
        push(current, next);
        current = next;
        cursor += 4;
        break;
      }
      case OPS.closePath: {
        push(current, start);
        current = start;
        break;
      }
      case OPS.rectangle: {
        const x = coords[cursor];
        const y = coords[cursor + 1];
        const w = coords[cursor + 2];
        const h = coords[cursor + 3];
        const corners = [
          project(x, y),
          project(x + w, y),
          project(x + w, y + h),
          project(x, y + h),
        ];
        for (let i = 0; i < 4; i++) push(corners[i], corners[(i + 1) % 4]);
        current = corners[0];
        start = corners[0];
        cursor += 4;
        break;
      }
      default:
        // An operator we don't model (shading, clipping…). We cannot know its arg count, so the
        // coordinate cursor would desync — abandon this path rather than emit garbage geometry.
        return;
    }
  }
}

/**
 * Both, for one page, in one pass — what the analyse call needs.
 *
 * @param {File|Blob} file  the original PDF
 * @param {number} pageNumber
 * @param {number} pageWidth  the width of the raster the page was rendered to
 */
export async function extractPageVectors(file, pageNumber, pageWidth) {
  try {
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
    const [textBlocks, segments] = await Promise.all([
      extractTextLayer(pdf, pageNumber, pageWidth),
      extractWallSegments(pdf, pageNumber, pageWidth),
    ]);
    return { textBlocks, segments };
  } catch (error) {
    console.warn('[pdfVector] extraction failed:', error?.message);
    return { textBlocks: [], segments: [] };
  }
}

export default { extractTextLayer, extractWallSegments, extractPageVectors };

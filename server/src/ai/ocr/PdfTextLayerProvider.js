// ASC 3D Takeoff — PDF text-layer "OCR" engine.
//
// A vector PDF already CONTAINS its text, with exact glyph positions. Running OCR on a raster
// of that text throws information away and then tries to guess it back. So when the client
// extracts the page's text layer (pdf.js `getTextContent`, see client/src/services/
// pdfVectorService.js) it ships those items with the analysis request and this engine passes
// them through — exact characters, exact coordinates, no recognition error, no API key, no
// per-page cost.
//
// It is therefore the PREFERRED engine whenever a text layer exists, and the configured OCR
// engine (Tesseract / Vision / …) handles the case it cannot: scanned, raster-only drawings.
//
// The blocks arrive in the page's PIXEL space (the same raster the measurements are drawn on),
// so they need no reprojection — the base class normalizes them to 0..1.

import { OcrProvider } from './OcrProvider.js';

export class PdfTextLayerProvider extends OcrProvider {
  constructor(config, deps = {}) {
    super('pdf-text-layer', config, deps);
  }

  // Available exactly when the caller supplied a text layer for this page.
  // eslint-disable-next-line class-methods-use-this
  async isAvailable() {
    return true;
  }

  // Text-layer coordinates come from the PDF itself, so they describe the WHOLE page — not
  // whatever crop of it happened to be uploaded for the vision model to look at.
  // eslint-disable-next-line class-methods-use-this
  get coordinateSpace() {
    return 'page';
  }

  // eslint-disable-next-line class-methods-use-this
  async run({ textBlocks = [], pageNumber = 1 }) {
    const blocks = mergeAdjacent(
      textBlocks
        .filter((item) => item && typeof item.text === 'string' && item.text.trim() !== '')
        .map((item, index) => ({
          id: `pdf-${pageNumber}-${index}`,
          text: item.text,
          // Embedded text is not "recognised" — it is read. It is as certain as the file itself.
          confidence: 1,
          pixelBbox: {
            x: Number(item.x) || 0,
            y: Number(item.y) || 0,
            width: Number(item.width) || 0,
            height: Number(item.height) || 0,
          },
        }))
        .filter((block) => block.pixelBbox.width > 0 && block.pixelBbox.height > 0)
    );

    return {
      blocks,
      warnings:
        blocks.length === 0
          ? ['The page has no embedded text layer — it is probably a scan. Configure an OCR engine to read it.']
          : [],
    };
  }
}

/**
 * pdf.js emits one item per text run, so a phrase like "Strata Lot" can arrive as two fragments.
 * Merge runs that share a baseline and sit within roughly a WORD SPACE of each other, so the
 * parser sees the phrase a human reads rather than loose glyphs.
 *
 * The gap threshold is derived from the FONT HEIGHT, not from the character count. That is not a
 * detail — it is the difference between reading a legend and destroying it. A one-character key
 * ("B", "P") in a 48px-wide cell has an "average character width" of 48px, so a character-count
 * estimate concludes that a 40px COLUMN GAP is just a word space, glues "B" onto "Balcony", and
 * the two-column parser never sees the row at all. Font height predicts inter-word spacing
 * regardless of how many characters happen to be in the run; character width does not.
 */
export function mergeAdjacent(blocks) {
  if (blocks.length === 0) return [];

  const sorted = [...blocks].sort((a, b) => {
    const dy = a.pixelBbox.y - b.pixelBbox.y;
    return Math.abs(dy) > Math.min(a.pixelBbox.height, b.pixelBbox.height) * 0.6
      ? dy
      : a.pixelBbox.x - b.pixelBbox.x;
  });

  const merged = [];
  for (const block of sorted) {
    const prev = merged[merged.length - 1];
    const gap = prev ? horizontalGap(prev, block) : Infinity;
    // A typical inter-word space is ~0.25–0.35 of the font height. Allow a generous 0.7 for
    // loose tracking; anything wider is a COLUMN, and columns must stay separate cells so the
    // two-column legend parser can read them as a row.
    const wordSpace = prev ? Math.min(prev.pixelBbox.height, block.pixelBbox.height) * 0.7 : 0;

    if (prev && sameLine(prev, block) && gap >= -wordSpace && gap <= wordSpace) {
      // A visible gap is preserved as a double space — the signal that separates a key from its
      // meaning when a producer emits them as ONE run ("P   PARKING").
      const separator = gap > wordSpace * 0.5 ? '  ' : ' ';
      prev.text = `${prev.text}${separator}${block.text}`;
      prev.pixelBbox = unionBox(prev.pixelBbox, block.pixelBbox);
      prev.confidence = Math.min(prev.confidence, block.confidence);
    } else {
      merged.push({ ...block, pixelBbox: { ...block.pixelBbox } });
    }
  }
  return merged;
}

function sameLine(a, b) {
  const aMid = a.pixelBbox.y + a.pixelBbox.height / 2;
  const bMid = b.pixelBbox.y + b.pixelBbox.height / 2;
  const tolerance = Math.min(a.pixelBbox.height, b.pixelBbox.height) * 0.6;
  return Math.abs(aMid - bMid) <= tolerance;
}

function horizontalGap(a, b) {
  return b.pixelBbox.x - (a.pixelBbox.x + a.pixelBbox.width);
}

function averageCharWidth(block) {
  const chars = Math.max(1, block.text.replace(/\s/g, '').length);
  return block.pixelBbox.width / chars;
}

function unionBox(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return { x, y, width: right - x, height: bottom - y };
}

export default PdfTextLayerProvider;

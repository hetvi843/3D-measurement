// ASC 3D Takeoff — OCR via a vision LLM (OpenAI or Azure OpenAI).
//
// Uses the SAME AIProvider abstraction as everything else rather than a second HTTP client —
// so this engine automatically works with whichever OpenAI-compatible endpoint is configured,
// and it inherits the timeout / retry / JSON-coercion behaviour for free.
//
// Trade-off worth stating plainly: a vision LLM reads text well but its coordinates are
// approximate — it estimates boxes, it does not measure them. So its blocks are marked with a
// reduced confidence, which flows straight into the confidence bands (TASK 14) and keeps its
// detections in the review queue. For coordinate-critical work prefer the PDF text layer (for
// vector drawings) or a purpose-built OCR engine (Tesseract / Vision) for scans.

import { OcrProvider } from './OcrProvider.js';
import { createProvider } from '../providers/registry.js';

// LLM-estimated geometry is never as trustworthy as a measured box. Cap accordingly.
const COORDINATE_CONFIDENCE_CEILING = 0.75;

const OCR_SCHEMA = {
  type: 'object',
  properties: {
    blocks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          confidence: { type: 'number' },
          x: { type: 'number' },
          y: { type: 'number' },
          width: { type: 'number' },
          height: { type: 'number' },
        },
        required: ['text', 'x', 'y', 'width', 'height'],
      },
    },
  },
  required: ['blocks'],
};

export class OpenAIVisionProvider extends OcrProvider {
  constructor(config, deps = {}) {
    super('openai-vision', config, deps);
    // Prefer a plain OpenAI key; fall back to an Azure OpenAI deployment if that is what's set.
    this.llm =
      deps.llm ||
      (config.openai.apiKey
        ? createProvider('openai', config, deps)
        : createProvider('azure', config, deps));
  }

  async isAvailable() {
    return this.llm.isConfigured();
  }

  async run({ image, pageNumber = 1 }) {
    const response = await this.llm.complete({
      system:
        'You are an OCR engine for architectural drawings. You transcribe text exactly as it ' +
        'appears and report where it is. You never interpret, translate or invent text.',
      prompt:
        'Transcribe every piece of text on this drawing.\n\n' +
        'For each one give: the exact text, and its bounding box as fractions of the image ' +
        '(x and y from the top-left corner, width and height, all between 0 and 1), plus your ' +
        'confidence between 0 and 1.\n\n' +
        'Include room names, legend rows, dimension strings, annotations and title-block text. ' +
        'Do not merge separate pieces of text into one entry — a legend key and its meaning are ' +
        'two entries.\n\n' +
        'Return JSON: { "blocks": [ { "text", "confidence", "x", "y", "width", "height" } ] }',
      images: [{ mime: image.mime, base64: image.base64 }],
      json: true,
      schema: OCR_SCHEMA,
    });

    const raw = Array.isArray(response.json?.blocks) ? response.json.blocks : [];

    return {
      blocks: raw
        .filter((block) => typeof block?.text === 'string' && block.text.trim() !== '')
        .map((block, index) => ({
          id: `llm-${pageNumber}-${index}`,
          text: block.text,
          confidence: Math.min(COORDINATE_CONFIDENCE_CEILING, Number(block.confidence) || 0.6),
          // The model answers in fractions; the contract wants pixels (the base class
          // re-normalizes), so scale them back onto the real raster.
          pixelBbox: {
            x: (Number(block.x) || 0) * image.width,
            y: (Number(block.y) || 0) * image.height,
            width: (Number(block.width) || 0) * image.width,
            height: (Number(block.height) || 0) * image.height,
          },
        })),
      warnings: [
        'Text positions from a vision model are estimates, not measurements — verify any ' +
          'boundary derived from them.',
      ],
    };
  }
}

export { COORDINATE_CONFIDENCE_CEILING };
export default OpenAIVisionProvider;

// ASC 3D Takeoff — OCR engine registry.
//
// Picks the engine for one page. Two rules, in order:
//
//   1. If the page carries an embedded TEXT LAYER, use it. Exact characters at exact
//      coordinates beat any OCR of a raster of that same text — always, regardless of what
//      OCR_PROVIDER says. This is not a fallback, it is the better answer.
//   2. Otherwise use the configured engine. If it isn't available (no key, package not
//      installed), fall back to Tesseract, which is local and needs no key. If even that cannot
//      run, the registry returns the NO-ENGINE provider: it reads nothing and says so, rather
//      than inventing text. Nothing here fabricates a result.

import { PdfTextLayerProvider } from './PdfTextLayerProvider.js';
import { TesseractProvider } from './TesseractProvider.js';
import { GoogleVisionProvider } from './GoogleVisionProvider.js';
import { AzureVisionProvider } from './AzureVisionProvider.js';
import { OpenAIVisionProvider } from './OpenAIVisionProvider.js';
import { NoOcrProvider } from './NoOcrProvider.js';
import { aiConfig as defaultConfig } from '../ai.config.js';

const CONSTRUCTORS = {
  none: NoOcrProvider,
  tesseract: TesseractProvider,
  'google-vision': GoogleVisionProvider,
  'azure-vision': AzureVisionProvider,
  'openai-vision': OpenAIVisionProvider,
  'pdf-text-layer': PdfTextLayerProvider,
};

export function createOcrProvider(name, config = defaultConfig, deps = {}) {
  const Ctor = CONSTRUCTORS[name] || NoOcrProvider;
  return new Ctor(config, deps);
}

/**
 * Pick the engine for ONE page.
 *
 * This is where "vector PDFs keep using vector extraction, scanned PDFs automatically switch to
 * OCR" actually happens — per page, not per document, because a real drawing set routinely mixes
 * them (a vector floor plan sheet and a scanned survey in the same PDF).
 *
 * @param {object} config
 * @param {object} [input]
 * @param {Array} [input.textBlocks] the page's embedded text layer, if the client extracted one
 * @returns {Promise<{ provider, requested, resolved, fallback, fallbackReason, scanned }>}
 */
export async function resolveOcrProvider(config = defaultConfig, input = {}, deps = {}) {
  const hasTextLayer = Array.isArray(input.textBlocks) && input.textBlocks.length > 0;
  const requested = config.ocrProvider;

  // VECTOR page: it carries its own text, exactly, at exact coordinates. No OCR engine can beat
  // reading it, and none is run.
  if (hasTextLayer) {
    return {
      provider: new PdfTextLayerProvider(config, deps),
      requested,
      resolved: 'pdf-text-layer',
      fallback: false,
      fallbackReason: null,
      scanned: false,
    };
  }

  // SCANNED page: no embedded text. Fall through to a real OCR engine.
  const chosen = requested === 'auto' ? autoChoice(config) : requested;
  const provider = createOcrProvider(chosen, config, deps);

  if (await provider.isAvailable()) {
    return { provider, requested, resolved: chosen, fallback: chosen !== requested, fallbackReason: null, scanned: true };
  }

  // The chosen engine can't run. If we were on `auto`, try Tesseract before giving up — it is
  // local and key-less, so it is nearly always the answer.
  if (chosen !== 'tesseract') {
    const tesseract = createOcrProvider('tesseract', config, deps);
    if (await tesseract.isAvailable()) {
      return {
        provider: tesseract,
        requested,
        resolved: 'tesseract',
        fallback: true,
        fallbackReason: `The "${chosen}" OCR engine is not configured — this scanned page was read with Tesseract instead.`,
        scanned: true,
      };
    }
  }

  return {
    provider: new NoOcrProvider(config, deps),
    requested,
    resolved: 'none',
    fallback: true,
    fallbackReason:
      `This page is a scan (it has no embedded text layer) and no OCR engine is available ` +
      `("${chosen}" could not run). No text will be read from it — proposals will be unnamed.`,
    scanned: true,
  };
}

// The best engine actually available for a scan. A purpose-built OCR engine MEASURES text boxes;
// a vision LLM estimates them — so a configured Vision API wins, Tesseract is the free fallback,
// and `openai-vision` is never selected implicitly (it costs per page and its coordinates are
// guesses; if that is the trade you want, name it in OCR_PROVIDER).
function autoChoice(config) {
  if (config.ocr.googleVision.apiKey) return 'google-vision';
  if (config.ocr.azureVision.apiKey && config.ocr.azureVision.endpoint) return 'azure-vision';
  return 'tesseract';
}

export { CONSTRUCTORS as OCR_CONSTRUCTORS };
export default resolveOcrProvider;

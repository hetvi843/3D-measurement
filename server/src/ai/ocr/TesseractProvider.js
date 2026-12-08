// ASC 3D Takeoff — Tesseract OCR engine (local, no API key, no per-page cost).
//
// This is the engine that makes "a scanned drawing still works" TRUE without asking anyone for a
// credit card. It ships as a real dependency and runs in-process, so `OCR_PROVIDER=auto` always
// has something to fall back to when a page has no embedded text layer.
//
// It is imported LAZILY all the same: tesseract.js pulls in a WASM core, and a server that only
// ever handles vector PDFs (the common case) should never pay that cost at boot. A resolution
// failure is reported as "unavailable" rather than crashing the process, which keeps an
// air-gapped or trimmed deployment serviceable instead of dead.

import { OcrProvider } from './OcrProvider.js';

let modulePromise;

async function loadTesseract() {
  if (modulePromise === undefined) {
    modulePromise = import('tesseract.js').catch((error) => {
      console.warn('[ocr] tesseract.js could not be loaded:', error?.message);
      return null;
    });
  }
  return modulePromise;
}

export class TesseractProvider extends OcrProvider {
  constructor(config, deps = {}) {
    super('tesseract', config, deps);
    this.loader = deps.loadTesseract || loadTesseract;
  }

  async isAvailable() {
    return Boolean(await this.loader());
  }

  async run({ image, pageNumber = 1 }) {
    const tesseract = await this.loader();
    const options = {};
    const { workerPath, corePath, langPath, cachePath } = this.config.ocr.tesseract;
    // These only need setting in an air-gapped deployment, where the language data has to come
    // from disk rather than the CDN. Left blank, tesseract.js fetches and caches it itself.
    if (workerPath) options.workerPath = workerPath;
    if (corePath) options.corePath = corePath;
    if (langPath) options.langPath = langPath;
    if (cachePath) options.cachePath = cachePath;

    const worker = await tesseract.createWorker(this.config.ocr.languages, 1, options);
    try {
      const { data } = await worker.recognize(image.buffer);

      // Prefer word-level boxes: a blueprint legend is a table, and line-level boxes would glue
      // the key column to the meaning column into one string, destroying the layout signal the
      // legend parser depends on.
      const words = data?.words?.length ? data.words : flattenWords(data);

      return {
        blocks: words.map((word, index) => ({
          id: `tess-${pageNumber}-${index}`,
          text: word.text,
          confidence: (word.confidence ?? 0) / 100,
          pixelBbox: bboxOf(word.bbox),
        })),
        warnings: [],
      };
    } finally {
      await worker.terminate();
    }
  }
}

function flattenWords(data) {
  const words = [];
  for (const block of data?.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        for (const word of line.words || []) words.push(word);
      }
    }
  }
  return words;
}

function bboxOf(bbox) {
  if (!bbox) return { x: 0, y: 0, width: 0, height: 0 };
  return {
    x: bbox.x0,
    y: bbox.y0,
    width: bbox.x1 - bbox.x0,
    height: bbox.y1 - bbox.y0,
  };
}

export default TesseractProvider;

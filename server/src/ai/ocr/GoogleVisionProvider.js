// ASC 3D Takeoff — Google Cloud Vision OCR engine.
//
// Uses DOCUMENT_TEXT_DETECTION (the dense-document model), which is markedly better than plain
// TEXT_DETECTION on drawings: it returns a word-level hierarchy with per-word confidence and
// vertex quads, which is exactly what the legend parser and the text-exclusion filter need.
//
// Key and endpoint come from env (GOOGLE_VISION_API_KEY, falling back to GOOGLE_API_KEY).

import { OcrProvider } from './OcrProvider.js';
import { AiProviderError } from '../ai.errors.js';

export class GoogleVisionProvider extends OcrProvider {
  constructor(config, deps = {}) {
    super('google-vision', config, deps);
  }

  async isAvailable() {
    return Boolean(this.config.ocr.googleVision.apiKey);
  }

  async run({ image, pageNumber = 1 }) {
    const { apiKey, endpoint } = this.config.ocr.googleVision;
    const url = `${endpoint}/images:annotate?key=${encodeURIComponent(apiKey)}`;

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            image: { content: image.base64 },
            features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
            imageContext: { languageHints: this.config.ocr.languages.split('+') },
          },
        ],
      }),
    });

    if (!res.ok) {
      throw new AiProviderError(`Google Vision returned ${res.status}`, {
        details: { status: res.status },
      });
    }

    const data = await res.json();
    const response = data?.responses?.[0];
    if (response?.error) {
      throw new AiProviderError(`Google Vision: ${response.error.message}`);
    }

    const blocks = [];
    let index = 0;
    for (const page of response?.fullTextAnnotation?.pages || []) {
      for (const block of page.blocks || []) {
        for (const paragraph of block.paragraphs || []) {
          for (const word of paragraph.words || []) {
            const text = (word.symbols || []).map((symbol) => symbol.text).join('');
            if (!text) continue;
            blocks.push({
              id: `gv-${pageNumber}-${index++}`,
              text,
              confidence: word.confidence ?? block.confidence ?? 0.9,
              pixelBbox: boundingBoxOf(word.boundingBox),
              polygon: verticesOf(word.boundingBox),
            });
          }
        }
      }
    }

    return { blocks, warnings: [] };
  }
}

function verticesOf(boundingBox) {
  const vertices = boundingBox?.vertices || boundingBox?.normalizedVertices || [];
  return vertices.map((v) => ({ x: v.x ?? 0, y: v.y ?? 0 }));
}

function boundingBoxOf(boundingBox) {
  const vertices = verticesOf(boundingBox);
  if (vertices.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  const xs = vertices.map((v) => v.x);
  const ys = vertices.map((v) => v.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export default GoogleVisionProvider;

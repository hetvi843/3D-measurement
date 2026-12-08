// ASC 3D Takeoff — Azure AI Vision OCR engine (Image Analysis 4.0, `read` feature).
//
// Synchronous single-call OCR: POST the image bytes, get back lines and words with polygon
// coordinates. Endpoint, key and API version all come from env.

import { OcrProvider } from './OcrProvider.js';
import { AiProviderError } from '../ai.errors.js';

export class AzureVisionProvider extends OcrProvider {
  constructor(config, deps = {}) {
    super('azure-vision', config, deps);
  }

  async isAvailable() {
    const { apiKey, endpoint } = this.config.ocr.azureVision;
    return Boolean(apiKey && endpoint);
  }

  async run({ image, pageNumber = 1 }) {
    const { apiKey, endpoint, apiVersion } = this.config.ocr.azureVision;
    const base = endpoint.replace(/\/+$/, '');
    const url = `${base}/computervision/imageanalysis:analyze?api-version=${encodeURIComponent(apiVersion)}&features=read`;

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': apiKey,
        'Content-Type': 'application/octet-stream',
      },
      body: image.buffer,
    });

    if (!res.ok) {
      throw new AiProviderError(`Azure Vision returned ${res.status}`, {
        details: { status: res.status },
      });
    }

    const data = await res.json();
    const blocks = [];
    let index = 0;

    for (const block of data?.readResult?.blocks || []) {
      for (const line of block.lines || []) {
        // Word-level, like the other engines — a legend's two columns must not be glued
        // together into one line string.
        for (const word of line.words || []) {
          blocks.push({
            id: `az-${pageNumber}-${index++}`,
            text: word.text,
            confidence: word.confidence ?? 0.9,
            pixelBbox: boundingBoxOf(word.boundingPolygon),
            polygon: (word.boundingPolygon || []).map((p) => ({ x: p.x, y: p.y })),
          });
        }
      }
    }

    return { blocks, warnings: [] };
  }
}

function boundingBoxOf(polygon) {
  const points = polygon || [];
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export default AzureVisionProvider;

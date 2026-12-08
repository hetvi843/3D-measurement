// ASC 3D Takeoff — Google Gemini provider (generateContent).
//
// Model, key and base URL come from ai.config (env). Gemini supports native structured output
// via `responseMimeType: application/json` + `responseSchema`, so JSON comes back parseable.
// Gemini's schema dialect is a subset of JSON Schema (no additionalProperties / $schema), so
// the shared schema is sanitised before it is sent.

import { AIProvider } from './AIProvider.js';

export class GeminiProvider extends AIProvider {
  constructor(config, deps = {}) {
    super('gemini', config, deps);
  }

  isConfigured() {
    return Boolean(this.config.gemini.apiKey);
  }

  get model() {
    return this.config.gemini.model;
  }

  async invoke(request) {
    const parts = [{ text: request.prompt }];
    for (const image of request.images) {
      parts.push({ inlineData: { mimeType: image.mime, data: image.base64 } });
    }

    const generationConfig = {
      temperature: request.temperature,
      maxOutputTokens: request.maxTokens,
    };
    if (request.json) {
      generationConfig.responseMimeType = 'application/json';
      if (request.schema) generationConfig.responseSchema = toGeminiSchema(request.schema);
    }

    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig,
    };
    if (request.system) {
      body.systemInstruction = { parts: [{ text: request.system }] };
    }

    const url =
      `${this.config.gemini.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent` +
      `?key=${encodeURIComponent(this.config.gemini.apiKey)}`;

    const data = await this.postJson(url, { body });

    const candidate = data?.candidates?.[0];
    const text = (candidate?.content?.parts || [])
      .map((part) => part?.text ?? '')
      .join('');

    return {
      text,
      truncated: candidate?.finishReason === 'MAX_TOKENS',
      usage: data?.usageMetadata
        ? {
            inputTokens: data.usageMetadata.promptTokenCount ?? 0,
            outputTokens: data.usageMetadata.candidatesTokenCount ?? 0,
          }
        : null,
    };
  }
}

// Gemini rejects the JSON Schema keywords it doesn't implement. Strip them recursively rather
// than maintaining a second, Gemini-specific copy of every schema.
export function toGeminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== 'object') return schema;

  const unsupported = new Set(['additionalProperties', '$schema', 'definitions', '$defs', 'default']);
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (unsupported.has(key)) continue;
    out[key] = toGeminiSchema(value);
  }
  return out;
}

export default GeminiProvider;

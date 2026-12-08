// ASC 3D Takeoff — Anthropic (Claude) provider, Messages API.
//
// Model, key and base URL come from ai.config (env). Claude has no `response_format`, so JSON
// is obtained the documented way: the schema is stated in the system prompt and the assistant
// turn is PREFILLED with `{`, which constrains the model to continue a JSON object. The `{` is
// stitched back onto the reply before parsing.

import { AIProvider } from './AIProvider.js';

export class ClaudeProvider extends AIProvider {
  constructor(config, deps = {}) {
    super('claude', config, deps);
  }

  isConfigured() {
    return Boolean(this.config.claude.apiKey);
  }

  get model() {
    return this.config.claude.model;
  }

  async invoke(request) {
    const content = [{ type: 'text', text: request.prompt }];
    for (const image of request.images) {
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: image.mime, data: image.base64 },
      });
    }

    const messages = [{ role: 'user', content }];
    // Prefill: forces the reply to open a JSON object instead of prose like "Here is the JSON:".
    if (request.json) {
      messages.push({ role: 'assistant', content: '{' });
    }

    const system = request.json && request.schema
      ? `${request.system}\n\nRespond with a single JSON object matching this JSON Schema. No prose, no markdown fences.\n${JSON.stringify(request.schema)}`
      : request.system;

    const data = await this.postJson(`${this.config.claude.baseUrl}/messages`, {
      headers: {
        'x-api-key': this.config.claude.apiKey,
        'anthropic-version': this.config.claude.version,
      },
      body: {
        model: this.model,
        system: system || undefined,
        messages,
        temperature: request.temperature,
        max_tokens: request.maxTokens,
      },
    });

    const text = (data?.content || [])
      .filter((part) => part?.type === 'text')
      .map((part) => part.text)
      .join('');

    return {
      // Re-attach the prefilled brace so the result is a complete JSON document.
      text: request.json ? `{${text}` : text,
      truncated: data?.stop_reason === 'max_tokens',
      usage: data?.usage
        ? { inputTokens: data.usage.input_tokens ?? 0, outputTokens: data.usage.output_tokens ?? 0 }
        : null,
    };
  }
}

export default ClaudeProvider;

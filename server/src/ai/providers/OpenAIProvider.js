// ASC 3D Takeoff — OpenAI provider (Chat Completions, vision-capable).
//
// Model, key and base URL all come from ai.config (env). Nothing is hardcoded here.
// Structured output is requested with `response_format: json_schema` when the caller supplies
// a schema, falling back to `json_object` otherwise — so the pipeline gets a parseable object
// rather than prose it has to guess at.

import { AIProvider } from './AIProvider.js';

export class OpenAIProvider extends AIProvider {
  constructor(config, deps = {}) {
    super('openai', config, deps);
  }

  isConfigured() {
    return Boolean(this.config.openai.apiKey);
  }

  get model() {
    return this.config.openai.model;
  }

  async invoke(request) {
    const body = {
      model: this.model,
      messages: buildMessages(request),
      temperature: request.temperature,
      max_tokens: request.maxTokens,
    };

    if (request.json) {
      body.response_format = request.schema
        ? {
            type: 'json_schema',
            json_schema: { name: 'blueprint_analysis', schema: request.schema, strict: false },
          }
        : { type: 'json_object' };
    }

    const headers = { Authorization: `Bearer ${this.config.openai.apiKey}` };
    if (this.config.openai.organization) {
      headers['OpenAI-Organization'] = this.config.openai.organization;
    }

    const data = await this.postJson(`${this.config.openai.baseUrl}/chat/completions`, {
      headers,
      body,
    });

    const choice = data?.choices?.[0];
    return {
      text: choice?.message?.content ?? '',
      // A `length` finish means the JSON is very likely truncated — surface it so the caller
      // can report a partial analysis instead of silently losing detections.
      truncated: choice?.finish_reason === 'length',
      usage: usageOf(data?.usage),
    };
  }
}

// OpenAI content parts: text first, then any images as data URLs.
export function buildMessages(request) {
  const content = [{ type: 'text', text: request.prompt }];
  for (const image of request.images) {
    content.push({
      type: 'image_url',
      image_url: { url: `data:${image.mime};base64,${image.base64}`, detail: 'high' },
    });
  }
  const messages = [];
  if (request.system) messages.push({ role: 'system', content: request.system });
  messages.push({ role: 'user', content });
  return messages;
}

export function usageOf(usage) {
  if (!usage) return null;
  return {
    inputTokens: usage.prompt_tokens ?? usage.input_tokens ?? 0,
    outputTokens: usage.completion_tokens ?? usage.output_tokens ?? 0,
  };
}

export default OpenAIProvider;

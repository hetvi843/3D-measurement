// ASC 3D Takeoff — Local model provider.
//
// Any OpenAI-compatible server the customer runs themselves: Ollama, LM Studio, vLLM,
// llama.cpp's server, or a self-hosted gateway. The wire format is OpenAI's /chat/completions,
// so this reuses that provider's message builder rather than duplicating it — the only real
// differences are that the BASE URL is mandatory (there is no vendor default to fall back on)
// and the API key is optional (most local servers have no auth at all).
//
// This exists because "Local Model" is a first-class deployment choice for a customer whose
// drawings must never leave their network — not a degraded mode.

import { AIProvider } from './AIProvider.js';
import { buildMessages, usageOf } from './OpenAIProvider.js';

export class LocalProvider extends AIProvider {
  constructor(config, deps = {}) {
    super('local', config, deps);
  }

  isConfigured() {
    // A local server is identified by its URL and the model it serves. No key is required —
    // requiring one would make a perfectly good keyless Ollama look "unconfigured".
    return Boolean(this.config.local?.baseUrl && this.config.local?.model);
  }

  get model() {
    return this.config.local?.model || '';
  }

  async invoke(request) {
    const body = {
      model: this.model,
      messages: buildMessages(request),
      temperature: request.temperature,
      max_tokens: request.maxTokens,
    };
    // Local servers vary in how much of the OpenAI schema they implement. `json_object` is the
    // widely-supported form; `json_schema` is not, and asking for it is a common 400.
    if (request.json) body.response_format = { type: 'json_object' };

    const headers = {};
    if (this.config.local.apiKey) headers.Authorization = `Bearer ${this.config.local.apiKey}`;

    const data = await this.postJson(`${trimSlash(this.config.local.baseUrl)}/chat/completions`, {
      headers,
      body,
    });

    const choice = data?.choices?.[0];
    return {
      text: choice?.message?.content ?? '',
      truncated: choice?.finish_reason === 'length',
      usage: usageOf(data?.usage),
    };
  }
}

const trimSlash = (url) => String(url || '').replace(/\/+$/, '');

export default LocalProvider;

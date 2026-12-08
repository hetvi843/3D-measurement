// ASC 3D Takeoff — Azure OpenAI provider.
//
// Same wire format as OpenAI (so the message/usage builders are reused, not re-implemented),
// but a different address and auth: Azure targets a *deployment* on your own resource endpoint
// and authenticates with `api-key`. All three values come from env
// (AZURE_OPENAI_ENDPOINT / AZURE_OPENAI_DEPLOYMENT / AZURE_OPENAI_API_KEY).

import { AIProvider } from './AIProvider.js';
import { buildMessages, usageOf } from './OpenAIProvider.js';

export class AzureOpenAIProvider extends AIProvider {
  constructor(config, deps = {}) {
    super('azure', config, deps);
  }

  isConfigured() {
    const { apiKey, endpoint, deployment } = this.config.azure;
    return Boolean(apiKey && endpoint && deployment);
  }

  /** Azure addresses a deployment name, which stands in for the model id everywhere else. */
  get model() {
    return this.config.azure.deployment;
  }

  async invoke(request) {
    const body = {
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

    const base = this.config.azure.endpoint.replace(/\/+$/, '');
    const url =
      `${base}/openai/deployments/${encodeURIComponent(this.model)}/chat/completions` +
      `?api-version=${encodeURIComponent(this.config.azure.apiVersion)}`;

    const data = await this.postJson(url, {
      headers: { 'api-key': this.config.azure.apiKey },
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

export default AzureOpenAIProvider;

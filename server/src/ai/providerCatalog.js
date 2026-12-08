// ASC 3D Takeoff — the AI provider catalog.
//
// ONE description of every provider the platform can talk to: what it is called, which fields an
// administrator must supply, and which model it falls back to when none is pinned. The
// AI Configuration screen renders itself from this, the validator validates against it, and the
// registry constructs from it — so adding a sixth vendor is a change to this file plus one
// provider class, and nothing else.
//
// What is NOT here, deliberately: any API key, any endpoint that isn't a public vendor default,
// and any assumption that a particular provider is "the" provider. Every key defaults to empty;
// a provider with no credentials is simply not configured, and the platform says so.

/** Fields whose value is a SECRET: encrypted at rest, never returned to the browser. */
export const SECRET_FIELDS = ['apiKey'];

export const PROVIDER_CATALOG = [
  {
    id: 'openai',
    label: 'OpenAI',
    description: 'GPT models via the OpenAI API (Chat Completions, vision-capable).',
    defaultModel: 'gpt-4o',
    defaultBaseUrl: 'https://api.openai.com/v1',
    requires: ['apiKey'],
    fields: ['apiKey', 'model', 'baseUrl', 'organization'],
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'claude',
    label: 'Claude (Anthropic)',
    description: 'Claude models via the Anthropic Messages API. Strong at structured reasoning over drawings.',
    defaultModel: 'claude-sonnet-4-5',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    requires: ['apiKey'],
    fields: ['apiKey', 'model', 'baseUrl'],
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    description: 'Gemini models via the Google Generative Language API.',
    defaultModel: 'gemini-2.0-flash',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requires: ['apiKey'],
    fields: ['apiKey', 'model', 'baseUrl'],
    docsUrl: 'https://aistudio.google.com/app/apikey',
  },
  {
    id: 'azure',
    label: 'Azure OpenAI',
    description: 'OpenAI models hosted in your own Azure tenant. Addresses a DEPLOYMENT, not a model name.',
    defaultModel: '',
    defaultBaseUrl: '',
    // Azure needs all three: without the endpoint and the deployment there is nothing to call.
    requires: ['apiKey', 'endpoint', 'deployment'],
    fields: ['apiKey', 'endpoint', 'deployment', 'apiVersion'],
    docsUrl: 'https://learn.microsoft.com/azure/ai-services/openai/',
  },
  {
    id: 'local',
    label: 'Local model',
    description:
      'Any OpenAI-compatible server you run yourself — Ollama, LM Studio, vLLM, llama.cpp. ' +
      'No key is required; the base URL is. Nothing leaves your network.',
    defaultModel: '',
    defaultBaseUrl: 'http://localhost:11434/v1',
    // A local server usually has no auth at all, so the KEY is optional and the URL is not.
    requires: ['baseUrl', 'model'],
    fields: ['apiKey', 'model', 'baseUrl'],
    docsUrl: 'https://github.com/ollama/ollama/blob/main/docs/openai.md',
  },
];

export const PROVIDER_IDS = PROVIDER_CATALOG.map((p) => p.id);

export const providerMeta = (id) => PROVIDER_CATALOG.find((p) => p.id === id) || null;

/** The vendor-default model for a provider, used when the administrator pins none. */
export const defaultModelFor = (id) => providerMeta(id)?.defaultModel ?? '';

/**
 * Which required fields a configuration is missing. Empty array → the provider is usable.
 * @param {string} id
 * @param {object} settings  { apiKey?, model?, baseUrl?, endpoint?, deployment?, … }
 */
export function missingFields(id, settings = {}) {
  const meta = providerMeta(id);
  if (!meta) return ['provider'];
  return meta.requires.filter((field) => {
    const value = settings[field];
    return value === undefined || value === null || String(value).trim() === '';
  });
}

/** True when a provider has everything it needs to make a real call. */
export const isProviderUsable = (id, settings) => missingFields(id, settings).length === 0;

export default PROVIDER_CATALOG;

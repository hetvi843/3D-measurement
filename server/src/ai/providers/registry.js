// ASC 3D Takeoff — AI provider registry.
//
// One factory. Every call site asks for "the provider" and gets whatever the company (or the
// environment) configured — no call site names a vendor.
//
// WHAT CHANGED, AND WHY IT MATTERS: this registry used to fall back to a MockProvider whenever
// the selected provider had no credentials, so an unconfigured system produced plausible-looking
// "AI" results forever. The mock is gone — deleted, not disabled. `resolveProvider` now returns
// `{ provider: null, reason }` and every caller is required to deal with that honestly:
//
//   • /ai/status        → configured: false, with the reason
//   • the AI Assist UI  → an empty state naming what is missing
//   • POST /ai/analyze  → 409 AI_PROVIDER_NOT_CONFIGURED
//
// There is no code path left in which the platform pretends an AI ran.

import { OpenAIProvider } from './OpenAIProvider.js';
import { ClaudeProvider } from './ClaudeProvider.js';
import { GeminiProvider } from './GeminiProvider.js';
import { AzureOpenAIProvider } from './AzureOpenAIProvider.js';
import { LocalProvider } from './LocalProvider.js';
import { aiConfig as defaultConfig } from '../ai.config.js';
import { missingFields } from '../providerCatalog.js';
import { settingsOf } from '../ai.config.js';

const CONSTRUCTORS = {
  openai: OpenAIProvider,
  claude: ClaudeProvider,
  gemini: GeminiProvider,
  azure: AzureOpenAIProvider,
  local: LocalProvider,
};

/** Construct a named provider, configured or not. Used by Test Connection and by tests. */
export function createProvider(name, config = defaultConfig, deps = {}) {
  const Ctor = CONSTRUCTORS[name];
  if (!Ctor) return null;
  return new Ctor(config, deps);
}

/**
 * The provider to use right now — or an explicit, explained nothing.
 *
 * @returns {{ provider: AIProvider|null, requested: string|null, configured: boolean, reason: string|null, missing: string[] }}
 */
export function resolveProvider(config = defaultConfig, deps = {}) {
  const requested = config.provider || null;

  if (!requested) {
    return {
      provider: null,
      requested: null,
      configured: false,
      missing: ['provider'],
      reason:
        'No AI provider is connected. An administrator can connect one in ' +
        'Settings → AI Configuration.',
    };
  }

  const provider = createProvider(requested, config, deps);
  if (!provider) {
    return {
      provider: null,
      requested,
      configured: false,
      missing: ['provider'],
      reason: `"${requested}" is not a provider this platform supports.`,
    };
  }

  if (provider.isConfigured()) {
    return { provider, requested, configured: true, missing: [], reason: null };
  }

  const missing = missingFields(requested, settingsOf(config, requested));
  return {
    provider: null,
    requested,
    configured: false,
    missing,
    reason:
      `The "${requested}" provider is selected but is not usable — missing: ${missing.join(', ')}. ` +
      'Complete it in Settings → AI Configuration.',
  };
}

export { CONSTRUCTORS as PROVIDER_CONSTRUCTORS };
export default resolveProvider;

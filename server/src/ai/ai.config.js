// ASC 3D Takeoff — AI subsystem configuration.
//
// THE ONLY place AI settings are assembled. Providers, the OCR layer, the prompt engine and the
// pipeline all take their settings from here, so switching provider or model is a configuration
// change — never a code change.
//
// Settings come from two places, in this order:
//
//   1. THE DATABASE — Settings → AI Configuration, per company. An administrator connects a
//      provider, the key is encrypted at rest (lib/secretBox.js), and that company's analyses use
//      it. This is the supported path.
//   2. THE ENVIRONMENT — the AI_PROVIDER / *_API_KEY variables that predate the settings screen.
//      Still honoured, so an existing deployment keeps working untouched, and so a single-tenant
//      install can be configured entirely from its .env.
//
// And if neither is present, there is a third state, which is the important one:
//
//   3. NOTHING. No provider is connected. The platform SAYS SO — `/ai/status` reports
//      `configured: false`, the AI Assist panel shows an empty state naming what is missing, and
//      an analysis request is refused with AI_PROVIDER_NOT_CONFIGURED. It does not substitute a
//      mock, it does not invent spaces, and it never lets a user believe an AI ran when none did.
//      (There WAS a MockProvider here. It has been deleted, not disabled.)
//
// Design rules, enforced by tests:
//   • No API key, endpoint or model name is hardcoded in provider code. The catalog holds the
//     vendor defaults; the provider classes name nothing.
//   • Every key defaults to absent. An absent key means "not configured" — never guessed.

import { PROVIDER_CATALOG, PROVIDER_IDS, defaultModelFor, missingFields } from './providerCatalog.js';

/** The providers the registry can construct. */
export const AI_PROVIDERS = PROVIDER_IDS;

// `auto` is the default and the right answer for almost everyone: a VECTOR page is read from its
// embedded text layer (exact, free, instant), and a SCANNED page falls through to the best OCR
// engine actually available — a paid Vision API if one is configured, otherwise Tesseract, which
// is local and needs no key. Naming an engine explicitly pins it.
export const OCR_PROVIDERS = ['auto', 'tesseract', 'google-vision', 'azure-vision', 'openai-vision'];

/**
 * Build the ENVIRONMENT half of the config.
 *
 * Read fresh (not frozen at import) so tests can flip variables, and so a container restart with
 * new secrets picks them up without a code change.
 */
export function loadAiConfig(source = process.env) {
  const read = (key, fallback = '') => {
    const v = source[key];
    return v === undefined || v === null || v === '' ? fallback : String(v);
  };
  const readNum = (key, fallback) => {
    const v = Number(source[key]);
    return Number.isFinite(v) ? v : fallback;
  };

  // A provider named in the environment is only honoured if the platform knows it. An unknown
  // (or blank) value means "no provider from the environment" — it never silently becomes one.
  const requested = read('AI_PROVIDER', '').toLowerCase().trim();
  const provider = AI_PROVIDERS.includes(requested) ? requested : null;

  const requestedOcr = read('OCR_PROVIDER', 'auto').toLowerCase().trim();
  const ocrProvider = OCR_PROVIDERS.includes(requestedOcr) ? requestedOcr : 'auto';

  return {
    provider,
    requestedProvider: requested || null,
    // Where the settings came from. Overwritten to 'company' when a DB configuration wins.
    source: provider ? 'environment' : null,
    ocrProvider,

    // Shared generation settings. temperature 0 → deterministic, repeatable detections.
    temperature: readNum('AI_TEMPERATURE', 0),
    maxTokens: readNum('AI_MAX_TOKENS', 8000),
    timeoutMs: readNum('AI_TIMEOUT_MS', 120_000),
    maxRetries: readNum('AI_MAX_RETRIES', 2),
    // Hard ceiling on an image sent to a provider (bytes, before base64). Guards cost + limits.
    maxImageBytes: readNum('AI_MAX_IMAGE_BYTES', 20_000_000),

    openai: {
      apiKey: read('OPENAI_API_KEY'),
      model: read('OPENAI_MODEL', defaultModelFor('openai')),
      baseUrl: read('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
      organization: read('OPENAI_ORG', ''),
    },
    claude: {
      apiKey: read('ANTHROPIC_API_KEY'),
      model: read('ANTHROPIC_MODEL', defaultModelFor('claude')),
      baseUrl: read('ANTHROPIC_BASE_URL', 'https://api.anthropic.com/v1'),
      version: read('ANTHROPIC_VERSION', '2023-06-01'),
    },
    gemini: {
      // GEMINI_API_KEY is the legacy name already present in this repo's .env — accepted as an
      // alias so an existing deployment keeps working.
      apiKey: read('GOOGLE_API_KEY') || read('GEMINI_API_KEY'),
      model: read('GOOGLE_MODEL', defaultModelFor('gemini')),
      baseUrl: read('GOOGLE_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta'),
    },
    azure: {
      apiKey: read('AZURE_OPENAI_API_KEY'),
      endpoint: read('AZURE_OPENAI_ENDPOINT'), // https://<resource>.openai.azure.com
      deployment: read('AZURE_OPENAI_DEPLOYMENT'), // the deployed model's name
      apiVersion: read('AZURE_OPENAI_API_VERSION', '2024-10-21'),
    },
    local: {
      // An OpenAI-compatible server you run yourself (Ollama, LM Studio, vLLM). Usually keyless.
      apiKey: read('LOCAL_AI_API_KEY'),
      model: read('LOCAL_AI_MODEL'),
      baseUrl: read('LOCAL_AI_BASE_URL'),
    },

    ocr: {
      languages: read('OCR_LANGUAGES', 'eng'),
      // Blocks below this confidence are kept but flagged (never silently dropped).
      minConfidence: readNum('OCR_MIN_CONFIDENCE', 0.3),
      // OCR of a large architectural raster is genuinely slow (tens of seconds). It gets its own
      // budget, separate from the LLM's, so a slow scan can't hang an analysis request forever.
      timeoutMs: readNum('OCR_TIMEOUT_MS', 180_000),
      tesseract: {
        // tesseract.js ships as a real dependency, so a scanned page always has a free, local,
        // key-less engine. These paths only matter in an air-gapped deployment, where the
        // language data must be served from disk instead of the CDN.
        workerPath: read('TESSERACT_WORKER_PATH', ''),
        corePath: read('TESSERACT_CORE_PATH', ''),
        langPath: read('TESSERACT_LANG_PATH', ''),
        cachePath: read('TESSERACT_CACHE_PATH', ''),
      },
      googleVision: {
        apiKey: read('GOOGLE_VISION_API_KEY') || read('GOOGLE_API_KEY'),
        endpoint: read('GOOGLE_VISION_ENDPOINT', 'https://vision.googleapis.com/v1'),
      },
      azureVision: {
        apiKey: read('AZURE_VISION_API_KEY'),
        endpoint: read('AZURE_VISION_ENDPOINT'), // https://<resource>.cognitiveservices.azure.com
        apiVersion: read('AZURE_VISION_API_VERSION', '2024-02-01'),
      },
    },

    // Confidence bands. At/above `high` → green; at/above `medium` → amber; below → red, and
    // ALWAYS requires explicit individual approval.
    confidence: {
      high: readNum('AI_CONFIDENCE_HIGH', 0.85),
      medium: readNum('AI_CONFIDENCE_MEDIUM', 0.6),
    },
  };
}

export const aiConfig = loadAiConfig();

/**
 * Overlay one company's stored provider settings onto the environment config.
 *
 * The result is the SAME shape the providers already consume, which is the whole point: a
 * provider class has no idea whether its key came from a .env file or an encrypted database
 * column, and it never will.
 *
 * @param {object} base        loadAiConfig() output
 * @param {object} settings    { provider, apiKey, model, baseUrl, organization, endpoint,
 *                               deployment, apiVersion, temperature, maxTokens }
 */
export function withProviderSettings(base, settings) {
  if (!settings?.provider || !AI_PROVIDERS.includes(settings.provider)) return base;

  const provider = settings.provider;
  const keep = (value, fallback) =>
    value === undefined || value === null || value === '' ? fallback : value;

  const slice = { ...base[provider] };
  slice.apiKey = keep(settings.apiKey, slice.apiKey);
  slice.model = keep(settings.model, slice.model || defaultModelFor(provider));
  slice.baseUrl = keep(settings.baseUrl, slice.baseUrl);
  if (provider === 'openai') slice.organization = keep(settings.organization, slice.organization);
  if (provider === 'azure') {
    slice.endpoint = keep(settings.endpoint, slice.endpoint);
    slice.deployment = keep(settings.deployment, slice.deployment);
    slice.apiVersion = keep(settings.apiVersion, slice.apiVersion);
  }

  return {
    ...base,
    provider,
    source: settings.source || 'company',
    temperature: Number.isFinite(settings.temperature) ? settings.temperature : base.temperature,
    maxTokens: Number.isFinite(settings.maxTokens) ? settings.maxTokens : base.maxTokens,
    [provider]: slice,
  };
}

/** The vendor settings a given provider actually needs, flattened for `missingFields`. */
export function settingsOf(config, provider) {
  const slice = config[provider] || {};
  return {
    apiKey: slice.apiKey || '',
    model: provider === 'azure' ? slice.deployment || '' : slice.model || '',
    baseUrl: slice.baseUrl || '',
    endpoint: slice.endpoint || '',
    deployment: slice.deployment || '',
  };
}

/** True when the selected provider has everything it needs to make a real call. */
export function isConfigured(config, provider = config.provider) {
  if (!provider || !AI_PROVIDERS.includes(provider)) return false;
  return missingFields(provider, settingsOf(config, provider)).length === 0;
}

/** The model/deployment id a given provider will use. Never a literal in provider code. */
export function modelFor(config, provider = config.provider) {
  if (!provider) return null;
  if (provider === 'azure') return config.azure.deployment || null;
  return config[provider]?.model || defaultModelFor(provider) || null;
}

/**
 * Public, credential-free description of what the AI subsystem can currently do. Safe to return
 * from the API and render in the UI — it contains booleans and names, never a key.
 *
 * `configured: false` is a first-class answer, not an error. The UI renders an honest empty state
 * from it; nothing downstream fabricates a result to fill the gap.
 */
export function describeAiConfig(config = loadAiConfig()) {
  const provider = config.provider;
  const configured = Boolean(provider) && isConfigured(config, provider);

  const ocrConfigured = {
    auto: true,
    // Tesseract ships as a real dependency and needs no key, so a scanned page always has a
    // working engine. The registry still probes it at call time (an air-gapped box that cannot
    // fetch its language data reports unavailable rather than pretending).
    tesseract: true,
    'google-vision': Boolean(config.ocr.googleVision.apiKey),
    'azure-vision': Boolean(config.ocr.azureVision.apiKey && config.ocr.azureVision.endpoint),
    'openai-vision': Boolean(config.openai.apiKey || config.azure.apiKey),
  };

  return {
    configured,
    provider: provider || null,
    model: configured ? modelFor(config, provider) : null,
    // Where the settings came from — so an administrator can tell a company setting from a
    // leftover environment variable without reading the server's shell.
    source: configured ? config.source : null,
    missing: provider ? missingFields(provider, settingsOf(config, provider)) : ['provider'],
    reason: configured
      ? null
      : provider
        ? `The "${provider}" provider is selected but is missing: ${missingFields(provider, settingsOf(config, provider)).join(', ')}.`
        : 'No AI provider is connected. An administrator can connect one in Settings → AI Configuration.',

    // The catalog, so the UI can render the connect screen without a second round-trip.
    catalog: PROVIDER_CATALOG.map(({ id, label, description, requires, fields, defaultModel, docsUrl }) => ({
      id,
      label,
      description,
      requires,
      fields,
      defaultModel,
      docsUrl,
    })),

    ocr: {
      provider: config.ocrProvider,
      // Vector pages never need OCR at all (their text is read from the PDF), so this reports
      // whether a SCANNED page can be read.
      resolved: resolveAutoOcr(config, ocrConfigured),
      available: OCR_PROVIDERS.filter((name) => ocrConfigured[name]),
    },
    confidence: config.confidence,
  };
}

/**
 * The engine `OCR_PROVIDER=auto` resolves to for a SCANNED page.
 *
 * Order is deliberate: a purpose-built OCR engine MEASURES text boxes, a vision LLM ESTIMATES
 * them — so a paid Vision API wins if one is configured, Tesseract (free, local, exact boxes) is
 * the fallback, and `openai-vision` is never chosen implicitly.
 */
export function resolveAutoOcr(config, ocrConfigured) {
  if (config.ocrProvider !== 'auto') return config.ocrProvider;
  if (ocrConfigured['google-vision']) return 'google-vision';
  if (ocrConfigured['azure-vision']) return 'azure-vision';
  return 'tesseract';
}

export { PROVIDER_CATALOG, missingFields, defaultModelFor };
export default aiConfig;

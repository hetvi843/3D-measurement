// ASC 3D Takeoff — AIProvider: the one interface every LLM vendor implements.
//
// The pipeline NEVER talks to a vendor SDK. It builds a vendor-neutral `AiRequest` (system
// prompt + user prompt + images + the JSON shape it expects back) and hands it to whichever
// provider the environment selected. Swapping OpenAI → Claude → Gemini → Azure is therefore a
// config change, and adding a fifth vendor means adding ONE file that extends this class.
//
// Why plain `fetch` and not the vendor SDKs: every one of these APIs is a single JSON POST.
// Going through fetch (a) adds zero npm dependencies — this repo's server deploys by copying
// source onto a volume, so a new dependency is a deploy hazard — (b) keeps request shaping
// explicit and unit-testable by injecting a fake fetch, and (c) means an SDK major bump can
// never break the pipeline.
//
// ---------------------------------------------------------------------------
// AiRequest
//   {
//     system:    string                      instructions (role/behaviour)
//     prompt:    string                      the task, built by the PromptEngine
//     images:    Array<{ mime, base64 }>     zero or more page/legend crops
//     json:      boolean                     demand a strict JSON object back
//     schema:    object|null                 JSON Schema describing the expected object
//     maxTokens: number
//     temperature: number
//   }
//
// AiResponse
//   {
//     text:     string          raw text the model produced
//     json:     object|null     parsed object when `json` was requested
//     provider: string          'openai' | 'claude' | 'gemini' | 'azure' | 'local'
//     model:    string
//     usage:    { inputTokens, outputTokens } | null
//     durationMs: number
//   }
// ---------------------------------------------------------------------------

import { AiNotConfiguredError, AiProviderError, AiResponseError, AiTimeoutError } from '../ai.errors.js';

export class AIProvider {
  /** @param {object} config the ai.config slice for this vendor + shared settings */
  constructor(name, config, { fetchImpl } = {}) {
    this.name = name;
    this.config = config;
    // Injectable for tests — production uses the global fetch (Node 18+).
    this.fetchImpl = fetchImpl || globalThis.fetch;
  }

  /** True when this provider has everything it needs to make a real call. */
  // eslint-disable-next-line class-methods-use-this
  isConfigured() {
    return false;
  }

  /** The model/deployment this provider will call. */
  // eslint-disable-next-line class-methods-use-this
  get model() {
    return '';
  }

  /**
   * Test Connection: prove that these credentials, this endpoint and this model actually work,
   * by making the smallest possible REAL call. Not a ping, not a key-format check — the only
   * thing that answers "will an analysis work?" is an analysis-shaped request.
   *
   * Uniform across vendors on purpose: a tiny completion exercises exactly the path a real run
   * takes (auth, URL, model id, response parsing), so a green tick here cannot be a lie.
   *
   * @returns {Promise<{ ok: boolean, latencyMs: number, model: string, message: string }>}
   */
  async verify() {
    const started = Date.now();
    if (!this.isConfigured()) {
      throw new AiNotConfiguredError(
        `The "${this.name}" provider is not usable yet — it is missing required settings.`,
        { details: { provider: this.name } }
      );
    }

    const response = await this.complete({
      system: 'You are a connectivity check. Answer with a single word.',
      prompt: 'Reply with the single word: OK',
      maxTokens: 16,
      temperature: 0,
      json: false,
    });

    return {
      ok: true,
      latencyMs: Date.now() - started,
      model: this.model,
      message: `Connected to ${this.name} (${this.model}) — the model responded in ${
        Date.now() - started
      }ms.`,
      sample: String(response.text || '').trim().slice(0, 80),
    };
  }

  /**
   * Run one completion. Subclasses implement `#call`; this wrapper owns the cross-vendor
   * concerns: configuration guard, timeout, retry with backoff, timing and JSON coercion.
   *
   * @param {object} request AiRequest
   * @returns {Promise<object>} AiResponse
   */
  async complete(request) {
    if (!this.isConfigured()) {
      throw new AiNotConfiguredError(
        `The "${this.name}" AI provider is selected but not configured. Complete it in ` +
          'Settings → AI Configuration.',
        { details: { provider: this.name } }
      );
    }

    const started = Date.now();
    const maxRetries = Math.max(0, this.config.maxRetries ?? 0);
    let lastError = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const raw = await this.#withTimeout(this.invoke(this.#normalize(request)));
        const response = {
          ...raw,
          provider: this.name,
          model: this.model,
          durationMs: Date.now() - started,
        };
        if (request.json) {
          response.json = coerceJson(response.text, response.json);
          if (!response.json) {
            throw new AiResponseError(
              `The ${this.name} provider did not return a JSON object`,
              { details: { preview: String(response.text || '').slice(0, 400) } }
            );
          }
        }
        return response;
      } catch (err) {
        lastError = err;
        // A misconfiguration or a malformed *request* will fail identically every time —
        // only transient faults (network, 429, 5xx, timeout) are worth retrying.
        if (!isRetryable(err) || attempt === maxRetries) break;
        await sleep(backoffMs(attempt));
      }
    }
    throw lastError;
  }

  /** Vendor call. Implemented by each subclass. Returns { text, json?, usage? }. */
  // eslint-disable-next-line class-methods-use-this, no-unused-vars
  async invoke(_request) {
    throw new AiProviderError('invoke() is not implemented for this provider');
  }

  // Fill in the shared generation defaults so every provider sees a complete request.
  #normalize(request) {
    return {
      system: request.system || '',
      prompt: request.prompt || '',
      images: Array.isArray(request.images) ? request.images : [],
      json: Boolean(request.json),
      schema: request.schema || null,
      maxTokens: request.maxTokens ?? this.config.maxTokens ?? 4000,
      temperature: request.temperature ?? this.config.temperature ?? 0,
      // Which task this is, and the STRUCTURED evidence behind the rendered prompt. The vendor
      // providers ignore both — they get the prompt text and the image, exactly as their API
      // expects. They are carried so a provider CAN shape a request from the evidence rather
      // than re-parse the prompt (Azure's structured outputs, a local model's grammar).
      task: request.task || null,
      context: request.context || null,
    };
  }

  #withTimeout(promise) {
    const ms = this.config.timeoutMs ?? 120_000;
    let timer;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new AiTimeoutError(`The ${this.name} provider did not respond within ${ms}ms`)),
        ms
      );
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  /** Shared HTTP helper: POST JSON, surface a non-2xx as a typed AiProviderError. */
  async postJson(url, { headers = {}, body }) {
    let res;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
    } catch (err) {
      // Network-level failure (DNS, refused, socket). Retryable.
      const wrapped = new AiProviderError(`Could not reach the ${this.name} provider: ${err.message}`);
      wrapped.retryable = true;
      throw wrapped;
    }

    if (!res.ok) {
      const detail = await safeText(res);
      const error = new AiProviderError(
        `The ${this.name} provider returned ${res.status}`,
        { details: { status: res.status, body: detail.slice(0, 500) } }
      );
      // 429 (rate limit) and 5xx (vendor fault) are worth another attempt; 4xx are not.
      error.retryable = res.status === 429 || res.status >= 500;
      throw error;
    }

    return res.json();
  }
}

// --- shared helpers ---------------------------------------------------------

/**
 * Turn a model's answer into an object.
 *
 * Models return JSON in three shapes even when asked for strict JSON: a bare object, a
 * ```json fenced block, or an object with prose either side. Rather than fail the whole
 * analysis on a stray sentence, extract the outermost balanced object. Returns null when
 * there is genuinely nothing parseable — the caller raises AiResponseError.
 */
export function coerceJson(text, alreadyParsed = null) {
  if (alreadyParsed && typeof alreadyParsed === 'object') return alreadyParsed;
  if (typeof text !== 'string' || text.trim() === '') return null;

  const stripped = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  try {
    const parsed = JSON.parse(stripped);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    /* fall through to balanced-object extraction */
  }

  const start = stripped.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i];
    if (escaped) {
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '"') {
      inString = !inString;
    } else if (!inString && ch === '{') {
      depth++;
    } else if (!inString && ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(stripped.slice(start, i + 1));
          return parsed && typeof parsed === 'object' ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function isRetryable(err) {
  if (err instanceof AiNotConfiguredError) return false;
  if (err instanceof AiTimeoutError) return true;
  return Boolean(err?.retryable);
}

function backoffMs(attempt) {
  // 500ms, 1s, 2s … with jitter so parallel page analyses don't retry in lockstep.
  const base = 500 * 2 ** attempt;
  return base + Math.floor(Math.random() * 250);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function safeText(res) {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

export default AIProvider;

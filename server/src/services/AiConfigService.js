// ASC 3D Takeoff — AiConfigService (Settings → AI Configuration).
//
// The business layer behind the AI Configuration screen, and the single function every other part
// of the AI subsystem calls to find out WHICH provider to use for a given tenant:
//
//     resolve(context) → the runtime config, in exactly the shape the providers already consume
//
// Resolution order:
//   1. the company's DEFAULT provider row (Settings → AI Configuration)
//   2. the environment (AI_PROVIDER + its key) — so a deployment configured before this screen
//      existed keeps working, unchanged
//   3. nothing — reported as `configured: false`, with the reason. Never a mock, never a guess.
//
// SECRETS. A key arrives here in plaintext exactly once (the administrator typed it), is sealed
// immediately (AES-256-GCM, lib/secretBox.js), and is only ever opened again inside `resolve` and
// `test`, on the server, in memory. `toApi()` is the ONLY serializer, and it cannot emit a key:
// it does not read the ciphertext column at all.

import { aiConfigRepository } from '../repositories/AiConfigRepository.js';
import { loadAiConfig, withProviderSettings, describeAiConfig, AI_PROVIDERS } from '../ai/ai.config.js';
import { PROVIDER_CATALOG, providerMeta, missingFields } from '../ai/providerCatalog.js';
import { createProvider } from '../ai/providers/registry.js';
import { seal, open, lastFour, secretsAvailable, SecretUnavailableError } from '../lib/secretBox.js';
import { BadRequestError, NotFoundError, AppError } from '../lib/AppError.js';

export class AiConfigService {
  constructor(repo = aiConfigRepository, { env = process.env, deps = {} } = {}) {
    this.repo = repo;
    this.env = env;
    this.deps = deps;
  }

  /**
   * The AI Configuration screen's entire payload: the catalog of supported providers, what this
   * company has configured, which is the default, and whether the server can store secrets at all.
   */
  async list(context) {
    const rows = await this.repo.list(context);
    const byProvider = new Map(rows.map((row) => [row.provider, row]));
    const env = loadAiConfig(this.env);

    return {
      // Whether THIS SERVER can encrypt a key. If not, the UI says so up front instead of letting
      // an administrator type a key into a form that is going to reject it.
      secretsAvailable: secretsAvailable(this.env),
      providers: PROVIDER_CATALOG.map((meta) => {
        const row = byProvider.get(meta.id) || null;
        return {
          ...toApi(row, meta),
          // An environment variable configuring this provider is surfaced, not hidden: it is the
          // difference between "nothing is set" and "something is set, just not by you".
          environment: describeEnvFallback(env, meta.id),
        };
      }),
      defaultProvider: rows.find((r) => r.isDefault && r.enabled)?.provider ?? null,
    };
  }

  /**
   * Create or update one provider's configuration.
   *
   * An empty `apiKey` means "leave the stored key alone" — so an administrator can change the
   * model or the temperature without re-typing a secret they cannot read back. `clearApiKey`
   * removes it explicitly.
   */
  async save(context, provider, dto = {}) {
    assertProvider(provider);
    const meta = providerMeta(provider);
    const existing = await this.repo.find(context, provider);

    const data = {
      label: trimOrNull(dto.label),
      model: trimOrNull(dto.model),
      temperature: numberOrNull(dto.temperature, { min: 0, max: 2, field: 'temperature' }),
      maxTokens: intOrNull(dto.maxTokens, { min: 1, max: 200_000, field: 'maxTokens' }),
      baseUrl: trimOrNull(dto.baseUrl) ?? (existing ? undefined : meta.defaultBaseUrl || null),
      organization: trimOrNull(dto.organization),
      endpoint: trimOrNull(dto.endpoint),
      deployment: trimOrNull(dto.deployment),
      apiVersion: trimOrNull(dto.apiVersion),
      enabled: dto.enabled === undefined ? true : Boolean(dto.enabled),
      updatedById: context.userId ?? null,
    };
    if (!existing) data.createdById = context.userId ?? null;

    if (dto.clearApiKey) {
      data.apiKeyCiphertext = null;
      data.apiKeyLast4 = null;
    } else if (typeof dto.apiKey === 'string' && dto.apiKey.trim() !== '') {
      const key = dto.apiKey.trim();
      try {
        data.apiKeyCiphertext = seal(key, this.env);
      } catch (error) {
        if (error instanceof SecretUnavailableError) {
          // Fail CLOSED and say exactly what to do. Storing the key in plaintext because the
          // server was misconfigured is not an option that exists.
          throw new AppError(error.message, { status: 503, code: 'AI_SECRET_STORE_UNAVAILABLE' });
        }
        throw error;
      }
      data.apiKeyLast4 = lastFour(key);
    }

    // Changing what actually gets CALLED invalidates the last test result: a new key, model or
    // endpoint has not been proven to work just because the old one had. But a save that touches
    // only temperature, token limit, label or the default flag leaves the tested credentials
    // untouched — so the "Connected" status persists instead of being wiped on every innocuous
    // save. (This is the "Save state" bug: re-saving a tested provider reset it to "Not tested".)
    if (existing) {
      const credentialsChanged =
        Boolean(dto.clearApiKey) ||
        (typeof dto.apiKey === 'string' && dto.apiKey.trim() !== '') ||
        fieldChanged(data.model, existing.model) ||
        fieldChanged(data.baseUrl, existing.baseUrl) ||
        fieldChanged(data.endpoint, existing.endpoint) ||
        fieldChanged(data.deployment, existing.deployment) ||
        fieldChanged(data.apiVersion, existing.apiVersion) ||
        fieldChanged(data.organization, existing.organization);
      if (credentialsChanged) {
        data.status = 'UNKNOWN';
        data.statusMessage = null;
        data.latencyMs = null;
        data.lastTestedAt = null;
      }
    }

    const saved = await this.repo.save(context, provider, prune(data), {
      makeDefault: Boolean(dto.isDefault),
    });
    return toApi(saved, meta);
  }

  async remove(context, provider) {
    assertProvider(provider);
    const removed = await this.repo.remove(context, provider);
    if (!removed) throw new NotFoundError('That provider is not configured', 'AI_PROVIDER_NOT_FOUND');
    return { provider, removed: true };
  }

  async setDefault(context, provider) {
    assertProvider(provider);
    const row = await this.repo.setDefault(context, provider);
    if (!row) throw new NotFoundError('That provider is not configured', 'AI_PROVIDER_NOT_FOUND');

    const missing = missingFields(provider, settingsFromRow(row, this.env));
    if (missing.length > 0) {
      // Allowed, but not silently: a default that cannot run is a configuration the administrator
      // needs to finish, and the response says which fields are outstanding.
      return { ...toApi(row, providerMeta(provider)), warning: `Not usable yet — missing: ${missing.join(', ')}.` };
    }
    return toApi(row, providerMeta(provider));
  }

  /**
   * Test Connection — a REAL call to the provider, with the stored (or just-typed) credentials.
   *
   * The result is recorded on the row, so Provider Status in the UI is a fact with a timestamp
   * rather than an assumption. A failure is returned as a result, not thrown: "your key is wrong"
   * is a successful test that says no.
   */
  async test(context, provider, overrides = {}) {
    assertProvider(provider);
    const row = await this.repo.find(context, provider);

    const settings = {
      provider,
      ...settingsFromRow(row, this.env),
      // A key typed into the form but not yet saved is testable — which is the point: an
      // administrator finds out it is wrong BEFORE committing it.
      ...(overrides.apiKey ? { apiKey: String(overrides.apiKey).trim() } : {}),
      ...(overrides.model ? { model: String(overrides.model).trim() } : {}),
      ...(overrides.baseUrl ? { baseUrl: String(overrides.baseUrl).trim() } : {}),
      ...(overrides.endpoint ? { endpoint: String(overrides.endpoint).trim() } : {}),
      ...(overrides.deployment ? { deployment: String(overrides.deployment).trim() } : {}),
    };

    const missing = missingFields(provider, {
      apiKey: settings.apiKey,
      model: provider === 'azure' ? settings.deployment : settings.model,
      baseUrl: settings.baseUrl,
      endpoint: settings.endpoint,
      deployment: settings.deployment,
    });
    if (missing.length > 0) {
      const result = {
        ok: false,
        provider,
        message: `Cannot test yet — missing: ${missing.join(', ')}.`,
        missing,
      };
      if (row) await this.repo.recordTest(context, provider, { status: 'ERROR', statusMessage: result.message });
      return result;
    }

    const config = withProviderSettings(loadAiConfig(this.env), settings);
    const instance = createProvider(provider, config, this.deps);

    try {
      const outcome = await instance.verify();
      if (row) {
        await this.repo.recordTest(context, provider, {
          status: 'OK',
          statusMessage: outcome.message,
          latencyMs: outcome.latencyMs,
        });
      }
      return { ok: true, provider, model: outcome.model, latencyMs: outcome.latencyMs, message: outcome.message };
    } catch (error) {
      const message = readableFailure(provider, error);
      if (row) await this.repo.recordTest(context, provider, { status: 'ERROR', statusMessage: message });
      return { ok: false, provider, message, code: error.code ?? null };
    }
  }

  /**
   * THE resolution function. Which provider does this tenant's next analysis use, and with what?
   *
   * @returns {Promise<{ config, configured: boolean, provider: string|null, source: string|null, reason: string|null }>}
   */
  async resolve(context) {
    const env = loadAiConfig(this.env);

    // 1. the company's default.
    const row = context?.companyId ? await this.repo.findDefault(context).catch(() => null) : null;
    if (row) {
      const settings = { provider: row.provider, source: 'company', ...settingsFromRow(row, this.env) };
      const config = withProviderSettings(env, settings);
      const missing = missingFields(row.provider, {
        apiKey: settings.apiKey,
        model: row.provider === 'azure' ? settings.deployment : settings.model,
        baseUrl: settings.baseUrl,
        endpoint: settings.endpoint,
        deployment: settings.deployment,
      });

      if (missing.length === 0) {
        return { config, configured: true, provider: row.provider, source: 'company', reason: null };
      }

      // A configured-but-incomplete default is a real state and must not silently fall through to
      // the environment: the administrator chose this provider, and needs to be told what it is
      // still missing. (A stored key that will not decrypt lands here too — see settingsFromRow.)
      return {
        config,
        configured: false,
        provider: row.provider,
        source: 'company',
        reason:
          `The "${row.provider}" provider is this workspace's default but is not usable — ` +
          `missing: ${missing.join(', ')}. Complete it in Settings → AI Configuration.`,
      };
    }

    // 2. the environment.
    const envStatus = describeAiConfig(env);
    if (envStatus.configured) {
      return { config: env, configured: true, provider: env.provider, source: 'environment', reason: null };
    }

    // 3. nothing.
    return {
      config: env,
      configured: false,
      provider: env.provider ?? null,
      source: null,
      reason: envStatus.reason,
    };
  }

  /** The credential-free capability report the UI renders its empty state from. */
  async status(context) {
    const resolved = await this.resolve(context);
    return {
      ...describeAiConfig(resolved.config),
      configured: resolved.configured,
      provider: resolved.provider,
      source: resolved.source,
      reason: resolved.reason,
      secretsAvailable: secretsAvailable(this.env),
    };
  }

  // --- AI Skills (TASK 3) ---------------------------------------------------
  //
  // Editable markdown definitions of what a company measures. They live in AI Configuration
  // because that is where "how our AI behaves" already belongs, and they reuse this service so a
  // skill is subject to exactly the same tenant scoping as a provider key.
  //
  // The design constraint that shapes all of it: PROVIDER-INDEPENDENT. A skill is a name and a
  // body of markdown. Nothing here knows, or can know, which vendor will read it — which is also
  // what makes a future custom model a consumer of these rows rather than a reason to rewrite.

  async listSkills(context) {
    const rows = await this.repo.listSkills(context);
    return rows.map(toSkillApi);
  }

  /**
   * The skills an analysis should be given: enabled, ordered, with empty bodies dropped.
   *
   * Called by AiService on every run. It returns `[]` — never throws — when skills are
   * unavailable for any reason, because a failure to load optional context must never take down
   * the analysis the user actually asked for.
   */
  async enabledSkills(context) {
    try {
      const rows = await this.repo.listSkills(context, { enabledOnly: true });
      return rows
        .filter((row) => String(row.content || '').trim())
        .map((row) => ({ name: row.name, content: row.content, enabled: true }));
    } catch {
      return [];
    }
  }

  async createSkill(context, dto = {}) {
    const name = requireSkillName(dto.name);
    const existing = await this.repo.findSkillByName(context, name);
    if (existing) {
      throw new BadRequestError(`A skill called "${name}" already exists.`, { code: 'AI_SKILL_DUPLICATE' });
    }
    const row = await this.repo.createSkill(context, {
      name,
      summary: trimOrNull(dto.summary),
      content: requireSkillContent(dto.content),
      enabled: dto.enabled !== false,
      sortOrder: Number.isFinite(Number(dto.sortOrder)) ? Number(dto.sortOrder) : 0,
      createdById: context.userId ?? null,
      updatedById: context.userId ?? null,
    });
    return toSkillApi(row);
  }

  async updateSkill(context, id, dto = {}) {
    const data = { updatedById: context.userId ?? null };
    if (dto.name !== undefined) {
      data.name = requireSkillName(dto.name);
      const clash = await this.repo.findSkillByName(context, data.name);
      if (clash && clash.id !== id) {
        throw new BadRequestError(`A skill called "${data.name}" already exists.`, { code: 'AI_SKILL_DUPLICATE' });
      }
    }
    if (dto.summary !== undefined) data.summary = trimOrNull(dto.summary);
    if (dto.content !== undefined) data.content = requireSkillContent(dto.content);
    // Enable/disable is the cheap, reversible control the client asked for: it changes whether a
    // definition reaches the model, and nothing else.
    if (dto.enabled !== undefined) data.enabled = Boolean(dto.enabled);
    if (dto.sortOrder !== undefined && Number.isFinite(Number(dto.sortOrder))) {
      data.sortOrder = Number(dto.sortOrder);
    }

    const row = await this.repo.updateSkill(context, id, data);
    if (!row) throw new NotFoundError('Skill not found', 'AI_SKILL_NOT_FOUND');
    return toSkillApi(row);
  }

  async removeSkill(context, id) {
    const removed = await this.repo.removeSkill(context, id);
    if (!removed) throw new NotFoundError('Skill not found', 'AI_SKILL_NOT_FOUND');
    return { removed: true, id };
  }
}

// --- helpers ----------------------------------------------------------------

function toSkillApi(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    summary: row.summary ?? null,
    content: row.content,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function requireSkillName(value) {
  const name = String(value ?? '').trim();
  if (!name) throw new BadRequestError('A skill needs a name', { code: 'AI_SKILL_NAME_REQUIRED' });
  if (name.length > 120) throw new BadRequestError('A skill name is at most 120 characters', { code: 'AI_SKILL_NAME_TOO_LONG' });
  return name;
}

function requireSkillContent(value) {
  const content = String(value ?? '').trim();
  if (!content) {
    throw new BadRequestError('A skill needs a definition — that is what the AI reads.', {
      code: 'AI_SKILL_CONTENT_REQUIRED',
    });
  }
  if (content.length > 50_000) {
    throw new BadRequestError('A skill definition is at most 50,000 characters', { code: 'AI_SKILL_CONTENT_TOO_LONG' });
  }
  return content;
}

function assertProvider(provider) {
  if (!AI_PROVIDERS.includes(provider)) {
    throw new BadRequestError(`"${provider}" is not a supported AI provider`, {
      code: 'AI_PROVIDER_UNKNOWN',
      details: { supported: AI_PROVIDERS },
    });
  }
}

/**
 * The usable settings behind a stored row: the decrypted key, plus whatever the environment still
 * supplies for the fields the administrator left blank.
 *
 * A key that will not decrypt (the encryption secret changed, the row was tampered with) comes
 * back as an EMPTY key, not a wrong one — so the provider reads as "not configured" and the
 * administrator is asked to re-enter it. A silently-wrong key would fail at analysis time, deep
 * in a workflow, with a vendor's 401 — which is exactly the kind of failure this avoids.
 */
function settingsFromRow(row, env) {
  if (!row) return {};
  const fallback = loadAiConfig(env)[row.provider] || {};
  return {
    apiKey: row.apiKeyCiphertext ? open(row.apiKeyCiphertext, env) || '' : fallback.apiKey || '',
    model: row.model || fallback.model || '',
    baseUrl: row.baseUrl || fallback.baseUrl || '',
    organization: row.organization || fallback.organization || '',
    endpoint: row.endpoint || fallback.endpoint || '',
    deployment: row.deployment || fallback.deployment || '',
    apiVersion: row.apiVersion || fallback.apiVersion || '',
    temperature: row.temperature ?? undefined,
    maxTokens: row.maxTokens ?? undefined,
  };
}

/**
 * The API shape of one provider. THE ONLY SERIALIZER — and it never touches `apiKeyCiphertext`,
 * so a key cannot reach the browser even by accident.
 */
function toApi(row, meta) {
  const base = {
    provider: meta.id,
    label: meta.label,
    description: meta.description,
    docsUrl: meta.docsUrl,
    requires: meta.requires,
    fields: meta.fields,
    defaultModel: meta.defaultModel,
    defaultBaseUrl: meta.defaultBaseUrl,
    configured: false,
  };
  if (!row) return base;

  const settings = {
    apiKey: row.apiKeyCiphertext ? 'stored' : '',
    model: row.model || meta.defaultModel,
    baseUrl: row.baseUrl || meta.defaultBaseUrl,
    endpoint: row.endpoint,
    deployment: row.deployment,
  };

  return {
    ...base,
    id: row.id,
    configured: missingFields(meta.id, settings).length === 0,
    missing: missingFields(meta.id, settings),
    customLabel: row.label,
    model: row.model,
    temperature: row.temperature,
    maxTokens: row.maxTokens,
    baseUrl: row.baseUrl,
    organization: row.organization,
    endpoint: row.endpoint,
    deployment: row.deployment,
    apiVersion: row.apiVersion,
    // The secret, as much of it as anyone is ever getting.
    hasApiKey: Boolean(row.apiKeyCiphertext),
    apiKeyLast4: row.apiKeyLast4,
    enabled: row.enabled,
    isDefault: row.isDefault,
    status: row.status,
    statusMessage: row.statusMessage,
    latencyMs: row.latencyMs,
    lastTestedAt: row.lastTestedAt,
    updatedAt: row.updatedAt,
  };
}

/** What (if anything) the ENVIRONMENT supplies for a provider — booleans only, never the key. */
function describeEnvFallback(env, provider) {
  const slice = env[provider] || {};
  const present = Boolean(slice.apiKey || (provider === 'local' && slice.baseUrl));
  if (!present) return null;
  return {
    hasApiKey: Boolean(slice.apiKey),
    model: provider === 'azure' ? slice.deployment || null : slice.model || null,
    selected: env.provider === provider,
    note: 'Set by a server environment variable. A configuration saved here overrides it.',
  };
}

/** A vendor failure, translated into something an administrator can act on. */
function readableFailure(provider, error) {
  const status = error?.details?.status;
  if (status === 401 || status === 403) {
    return `${providerMeta(provider).label} rejected the API key (HTTP ${status}). Check the key and try again.`;
  }
  if (status === 404) {
    return `${providerMeta(provider).label} does not recognise that model or deployment (HTTP 404). Check the model name.`;
  }
  if (status === 429) {
    return `${providerMeta(provider).label} rate-limited the request (HTTP 429). The key works, but the account is at its limit.`;
  }
  return error?.message || 'The connection test failed.';
}

const trimOrNull = (value) =>
  value === undefined ? undefined : value === null || String(value).trim() === '' ? null : String(value).trim();

// A field materially changed only when it was actually SENT (not `undefined`, which `prune` drops
// and leaves the stored value alone) AND its new value differs from what is stored.
const fieldChanged = (next, prev) => next !== undefined && (next ?? null) !== (prev ?? null);

function numberOrNull(value, { min, max, field }) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new BadRequestError(`${field} must be a number between ${min} and ${max}`, {
      code: 'AI_CONFIG_INVALID',
    });
  }
  return n;
}

function intOrNull(value, options) {
  const n = numberOrNull(value, options);
  return n === undefined || n === null ? n : Math.round(n);
}

/** Drop the `undefined`s so an unsent field is left alone rather than nulled. */
const prune = (data) =>
  Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));

export const aiConfigService = new AiConfigService();
export default aiConfigService;

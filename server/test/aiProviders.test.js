// ASC 3D Takeoff — AI provider layer (TASKS 2, 16, 17).
//
// The load-bearing promises of this module, each held to account below:
//
//   1. The pipeline is PROVIDER-AGNOSTIC. Five vendors, one interface, no vendor named at a call
//      site, no model id hardcoded in provider code.
//   2. THERE IS NO MOCK. With no credentials the registry resolves to NOTHING and says why. It
//      does not substitute a fake provider that produces plausible "AI" results forever — that is
//      the most dangerous thing this subsystem could do, and these tests forbid it.
//   3. A key NEVER leaks: not into a request body, not into a status payload, not to the browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAiConfig, describeAiConfig, AI_PROVIDERS } from '../src/ai/ai.config.js';
import { defaultModelFor, PROVIDER_CATALOG } from '../src/ai/providerCatalog.js';
import { createProvider, resolveProvider } from '../src/ai/providers/registry.js';
import { coerceJson } from '../src/ai/providers/AIProvider.js';
import { toGeminiSchema } from '../src/ai/providers/GeminiProvider.js';
import { AiNotConfiguredError, AiProviderError } from '../src/ai/ai.errors.js';

// A config with NO credentials at all — the state a fresh checkout is in.
const bare = () => loadAiConfig({ AI_MAX_RETRIES: '0' });

// A fake fetch that records the request and replays a canned vendor response.
function fakeFetch(response, record = {}) {
  return async (url, options) => {
    record.url = url;
    record.options = options;
    record.body = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => response,
      text: async () => JSON.stringify(response),
    };
  };
}

test('every advertised provider can be constructed', () => {
  for (const name of AI_PROVIDERS) {
    const provider = createProvider(name, bare());
    assert.equal(provider.name, name, `${name} did not identify itself`);
    assert.equal(typeof provider.complete, 'function');
  }
});

test('THERE IS NO MOCK PROVIDER — one cannot even be constructed', () => {
  assert.equal(createProvider('mock', bare()), null, 'the mock is deleted, not disabled');
  assert.ok(!AI_PROVIDERS.includes('mock'), 'and it is not advertised as a provider');
});

test('with nothing connected the registry resolves to NOTHING, and says why', () => {
  const { provider, configured, reason } = resolveProvider(bare());

  assert.equal(provider, null, 'no provider — and emphatically not a fake one');
  assert.equal(configured, false);
  assert.match(reason, /no ai provider is connected/i);
  assert.match(reason, /Settings/i, 'the reason tells the user where to fix it');
});

test('a provider selected but not credentialed resolves to nothing, naming what is missing', () => {
  const { provider, requested, configured, missing, reason } = resolveProvider(
    loadAiConfig({ AI_PROVIDER: 'openai', OPENAI_API_KEY: '' })
  );

  assert.equal(requested, 'openai');
  assert.equal(provider, null);
  assert.equal(configured, false);
  assert.deepEqual(missing, ['apiKey']);
  assert.match(reason, /missing: apiKey/i);
});

test('adding ONLY an API key switches the system to the live provider', () => {
  const before = resolveProvider(loadAiConfig({ AI_PROVIDER: 'claude', ANTHROPIC_API_KEY: '' }));
  assert.equal(before.provider, null);

  const after = resolveProvider(loadAiConfig({ AI_PROVIDER: 'claude', ANTHROPIC_API_KEY: 'sk-ant-test' }));
  assert.equal(after.provider.name, 'claude');
  assert.equal(after.configured, true);
});

test('a local model needs a URL and a model, not a key', () => {
  const keyless = resolveProvider(
    loadAiConfig({
      AI_PROVIDER: 'local',
      LOCAL_AI_BASE_URL: 'http://localhost:11434/v1',
      LOCAL_AI_MODEL: 'llama3',
    })
  );
  assert.equal(keyless.configured, true, 'a keyless Ollama is configured, not "unconfigured"');
  assert.equal(keyless.provider.model, 'llama3');

  const noUrl = resolveProvider(loadAiConfig({ AI_PROVIDER: 'local', LOCAL_AI_MODEL: 'llama3' }));
  assert.equal(noUrl.configured, false);
  assert.ok(noUrl.missing.includes('baseUrl'));
});

test('a real provider that is asked to run without a key fails loudly, never silently', async () => {
  const provider = createProvider('openai', loadAiConfig({ OPENAI_API_KEY: '' }));
  await assert.rejects(
    () => provider.complete({ prompt: 'hi' }),
    (err) => err instanceof AiNotConfiguredError && err.status === 503
  );
});

test('no model name is hardcoded in provider code — every one comes from env', () => {
  const openai = createProvider('openai', loadAiConfig({ OPENAI_API_KEY: 'k', OPENAI_MODEL: 'my-model-x' }));
  const claude = createProvider('claude', loadAiConfig({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'my-claude-x' }));
  const gemini = createProvider('gemini', loadAiConfig({ GOOGLE_API_KEY: 'k', GOOGLE_MODEL: 'my-gemini-x' }));
  const azure = createProvider(
    'azure',
    loadAiConfig({ AZURE_OPENAI_API_KEY: 'k', AZURE_OPENAI_ENDPOINT: 'https://x', AZURE_OPENAI_DEPLOYMENT: 'my-deployment' })
  );

  assert.equal(openai.model, 'my-model-x');
  assert.equal(claude.model, 'my-claude-x');
  assert.equal(gemini.model, 'my-gemini-x');
  assert.equal(azure.model, 'my-deployment');
});

test('the vendor defaults live in ONE file (the catalog), and configuration overrides them', () => {
  const config = loadAiConfig({ OPENAI_API_KEY: 'k' }); // no OPENAI_MODEL
  assert.equal(config.openai.model, defaultModelFor('openai'));

  // Every advertised provider must be described in the catalog: the AI Configuration screen
  // renders its form from it, so a provider missing here is a provider nobody can connect.
  for (const name of AI_PROVIDERS) {
    assert.ok(PROVIDER_CATALOG.find((p) => p.id === name), `${name} is not in the catalog`);
  }
});

test('GEMINI_API_KEY is accepted as an alias for GOOGLE_API_KEY (existing deployments keep working)', () => {
  const config = loadAiConfig({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'legacy-key' });
  assert.equal(config.gemini.apiKey, 'legacy-key');
  assert.equal(resolveProvider(config).provider.name, 'gemini');
});

test('an unknown AI_PROVIDER is ignored — it never becomes a silent default', () => {
  const config = loadAiConfig({ AI_PROVIDER: 'not-a-vendor' });
  assert.equal(config.provider, null);
  assert.equal(describeAiConfig(config).configured, false);
});

// --- request shaping (the part that must be right the day a key is added) ----

test('OpenAI: sends the model, the image and a JSON-schema response format', async () => {
  const record = {};
  const provider = createProvider(
    'openai',
    loadAiConfig({ OPENAI_API_KEY: 'sk-test', OPENAI_MODEL: 'gpt-test' }),
    { fetchImpl: fakeFetch({ choices: [{ message: { content: '{"spaces":[]}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }, record) }
  );

  const response = await provider.complete({
    system: 'sys',
    prompt: 'find the spaces',
    images: [{ mime: 'image/png', base64: 'AAA' }],
    json: true,
    schema: { type: 'object' },
  });

  assert.match(record.url, /\/chat\/completions$/);
  assert.equal(record.options.headers.Authorization, 'Bearer sk-test');
  assert.equal(record.body.model, 'gpt-test');
  assert.equal(record.body.response_format.type, 'json_schema');
  assert.equal(record.body.messages[0].role, 'system');
  assert.equal(record.body.messages[1].content[1].type, 'image_url');
  assert.match(record.body.messages[1].content[1].image_url.url, /^data:image\/png;base64,AAA$/);

  assert.deepEqual(response.json, { spaces: [] });
  assert.deepEqual(response.usage, { inputTokens: 10, outputTokens: 5 });
});

test('Claude: prefills the assistant turn with "{" and reassembles the JSON', async () => {
  const record = {};
  const provider = createProvider(
    'claude',
    loadAiConfig({ ANTHROPIC_API_KEY: 'sk-ant', ANTHROPIC_MODEL: 'claude-test' }),
    // The model continues from the prefilled brace, so it does NOT repeat it.
    { fetchImpl: fakeFetch({ content: [{ type: 'text', text: '"spaces":[]}' }], stop_reason: 'end_turn' }, record) }
  );

  const response = await provider.complete({ system: 'sys', prompt: 'go', json: true, schema: { type: 'object' } });

  assert.equal(record.options.headers['x-api-key'], 'sk-ant');
  assert.equal(record.options.headers['anthropic-version'], '2023-06-01');
  assert.equal(record.body.messages.at(-1).role, 'assistant');
  assert.equal(record.body.messages.at(-1).content, '{');
  assert.deepEqual(response.json, { spaces: [] });
});

test('Gemini: uses native structured output and strips the schema keywords it rejects', async () => {
  const record = {};
  const provider = createProvider(
    'gemini',
    loadAiConfig({ GOOGLE_API_KEY: 'g-key', GOOGLE_MODEL: 'gemini-test' }),
    { fetchImpl: fakeFetch({ candidates: [{ content: { parts: [{ text: '{"spaces":[]}' }] }, finishReason: 'STOP' }] }, record) }
  );

  await provider.complete({
    prompt: 'go',
    json: true,
    schema: { type: 'object', additionalProperties: false, properties: { a: { type: 'string', default: 'x' } } },
  });

  assert.match(record.url, /models\/gemini-test:generateContent/);
  assert.match(record.url, /key=g-key/);
  assert.equal(record.body.generationConfig.responseMimeType, 'application/json');
  assert.equal(record.body.generationConfig.responseSchema.additionalProperties, undefined);
  assert.equal(record.body.generationConfig.responseSchema.properties.a.default, undefined);
});

test('Azure: addresses the deployment on the configured endpoint with api-key auth', async () => {
  const record = {};
  const provider = createProvider(
    'azure',
    loadAiConfig({
      AZURE_OPENAI_API_KEY: 'az-key',
      AZURE_OPENAI_ENDPOINT: 'https://my-resource.openai.azure.com/',
      AZURE_OPENAI_DEPLOYMENT: 'my-gpt',
      AZURE_OPENAI_API_VERSION: '2024-10-21',
    }),
    { fetchImpl: fakeFetch({ choices: [{ message: { content: '{}' } }] }, record) }
  );

  await provider.complete({ prompt: 'go', json: true });

  assert.equal(
    record.url,
    'https://my-resource.openai.azure.com/openai/deployments/my-gpt/chat/completions?api-version=2024-10-21'
  );
  assert.equal(record.options.headers['api-key'], 'az-key');
  assert.equal(record.options.headers.Authorization, undefined, 'Azure must not send a bearer token');
});

test('an API key never appears in a request body — only in headers or the signed URL', async () => {
  const record = {};
  const provider = createProvider(
    'openai',
    loadAiConfig({ OPENAI_API_KEY: 'sk-super-secret' }),
    { fetchImpl: fakeFetch({ choices: [{ message: { content: '{}' } }] }, record) }
  );
  await provider.complete({ prompt: 'go', json: true });

  assert.ok(!JSON.stringify(record.body).includes('sk-super-secret'));
});

test('the status payload never contains a credential', () => {
  const described = describeAiConfig(
    loadAiConfig({
      AI_PROVIDER: 'openai',
      OPENAI_API_KEY: 'sk-super-secret',
      ANTHROPIC_API_KEY: 'sk-ant-secret',
    })
  );

  const serialized = JSON.stringify(described);
  assert.ok(!serialized.includes('sk-super-secret'));
  assert.ok(!serialized.includes('sk-ant-secret'));
  assert.equal(described.configured, true);
  assert.equal(described.provider, 'openai');
});

test('an unconfigured status is an honest, actionable answer — not an error, and not a pretence', () => {
  const described = describeAiConfig(loadAiConfig({}));

  assert.equal(described.configured, false);
  assert.equal(described.provider, null);
  assert.equal(described.model, null, 'no model is named, because no model will run');
  assert.match(described.reason, /Settings/, 'it says exactly where to connect one');
  assert.ok(described.catalog.length > 0, 'and offers the providers to choose from');
});

test('Test Connection makes a REAL call, so a green tick cannot be a lie', async () => {
  const record = {};
  const provider = createProvider(
    'openai',
    loadAiConfig({ OPENAI_API_KEY: 'sk-live', OPENAI_MODEL: 'gpt-test' }),
    { fetchImpl: fakeFetch({ choices: [{ message: { content: 'OK' } }] }, record) }
  );

  const result = await provider.verify();

  assert.equal(result.ok, true);
  assert.equal(result.model, 'gpt-test');
  // The same endpoint a real analysis hits — a "test" that checked the key's FORMAT would pass
  // for a revoked key, which is precisely the reassurance nobody needs.
  assert.match(record.url, /chat\/completions$/);
});

test('Test Connection on an unconfigured provider refuses rather than reporting success', async () => {
  const provider = createProvider('openai', loadAiConfig({ OPENAI_API_KEY: '' }));
  await assert.rejects(() => provider.verify(), AiNotConfiguredError);
});

test('a 4xx is not retried; a 429/5xx is', async () => {
  let calls = 0;
  const failing = (status) => async () => {
    calls++;
    return { ok: false, status, text: async () => 'nope', json: async () => ({}) };
  };

  calls = 0;
  const badRequest = createProvider('openai', loadAiConfig({ OPENAI_API_KEY: 'k', AI_MAX_RETRIES: '2' }), {
    fetchImpl: failing(400),
  });
  await assert.rejects(() => badRequest.complete({ prompt: 'x' }), AiProviderError);
  assert.equal(calls, 1, 'a 400 is a bug in our request — retrying it just burns money');

  calls = 0;
  const rateLimited = createProvider('openai', loadAiConfig({ OPENAI_API_KEY: 'k', AI_MAX_RETRIES: '2' }), {
    fetchImpl: failing(429),
  });
  await assert.rejects(() => rateLimited.complete({ prompt: 'x' }), AiProviderError);
  assert.equal(calls, 3, 'a rate limit is transient — retry it');
});

test('a provider that returns prose instead of JSON raises a typed error', async () => {
  const provider = createProvider('openai', loadAiConfig({ OPENAI_API_KEY: 'k', AI_MAX_RETRIES: '0' }), {
    fetchImpl: fakeFetch({ choices: [{ message: { content: 'I am afraid I cannot do that.' } }] }),
  });
  await assert.rejects(
    () => provider.complete({ prompt: 'x', json: true }),
    (err) => err.name === 'AiResponseError' && err.status === 502 && /did not return a JSON object/i.test(err.message)
  );
});

// --- JSON coercion ----------------------------------------------------------

test('coerceJson survives the three shapes models actually return', () => {
  assert.deepEqual(coerceJson('{"a":1}'), { a: 1 });
  assert.deepEqual(coerceJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(coerceJson('Here you go:\n{"a":1}\nHope that helps!'), { a: 1 });
  assert.equal(coerceJson('no json at all'), null);
  assert.equal(coerceJson(''), null);
});

test('coerceJson is not fooled by braces inside strings', () => {
  assert.deepEqual(coerceJson('{"label":"Room {A}","n":1}'), { label: 'Room {A}', n: 1 });
});

test('toGeminiSchema recurses into nested objects and arrays', () => {
  const cleaned = toGeminiSchema({
    type: 'object',
    additionalProperties: false,
    properties: {
      list: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { x: { type: 'number' } } } },
    },
  });
  assert.equal(cleaned.additionalProperties, undefined);
  assert.equal(cleaned.properties.list.items.additionalProperties, undefined);
  assert.equal(cleaned.properties.list.items.properties.x.type, 'number');
});

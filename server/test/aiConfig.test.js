// ASC 3D Takeoff — Settings → AI Configuration.
//
// The promises this module makes to an administrator, each held to account below:
//
//   1. A key typed in here is ENCRYPTED at rest and NEVER comes back out to the browser.
//   2. Which provider runs is resolved per TENANT: the company's default, else the environment,
//      else nothing — and "nothing" is stated, not papered over.
//   3. Test Connection is a REAL call. A green tick means the model answered.
//   4. Editing a configuration invalidates its last test result, because what was proven to work
//      was the old configuration.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AiConfigService } from '../src/services/AiConfigService.js';
import { seal, open, lastFour, secretsAvailable, SecretUnavailableError } from '../src/lib/secretBox.js';

const ENV = { AI_CONFIG_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') };
const CONTEXT = { companyId: 'company-1', userId: 'user-1' };

// An in-memory stand-in for AiConfigRepository — the same contract, none of the Postgres.
function makeRepo(rows = []) {
  const store = new Map(rows.map((row) => [row.provider, row]));
  return {
    store,
    async list() {
      return [...store.values()];
    },
    async find(_ctx, provider) {
      return store.get(provider) ?? null;
    },
    async findDefault() {
      return [...store.values()].find((r) => r.isDefault && r.enabled) ?? null;
    },
    async save(_ctx, provider, data, { makeDefault } = {}) {
      if (makeDefault) for (const row of store.values()) row.isDefault = false;
      const existing = store.get(provider);
      const row = {
        ...(existing || { provider, enabled: true, isDefault: store.size === 0, status: 'UNKNOWN' }),
        ...data,
        ...(makeDefault ? { isDefault: true } : {}),
      };
      store.set(provider, row);
      return row;
    },
    async setDefault(_ctx, provider) {
      const row = store.get(provider);
      if (!row) return null;
      for (const other of store.values()) other.isDefault = false;
      row.isDefault = true;
      return row;
    },
    async recordTest(_ctx, provider, result) {
      const row = store.get(provider);
      if (!row) return null;
      Object.assign(row, result, { lastTestedAt: new Date() });
      return row;
    },
    async remove(_ctx, provider) {
      return store.delete(provider);
    },
  };
}

// A fake HTTP transport, not a fake provider: the real OpenAIProvider builds the real request.
const fakeFetch = (response, { ok = true, status = 200 } = {}) => async () => ({
  ok,
  status,
  json: async () => response,
  text: async () => JSON.stringify(response),
});

// --- secrets ----------------------------------------------------------------

test('a key is sealed, opened, and never stored in the clear', () => {
  const envelope = seal('sk-super-secret-value', ENV);

  assert.ok(!envelope.includes('sk-super-secret-value'), 'the ciphertext does not contain the key');
  assert.match(envelope, /^v1\./, 'and it is versioned, so the scheme can be rotated');
  assert.equal(open(envelope, ENV), 'sk-super-secret-value');
  assert.equal(lastFour('sk-super-secret-value'), 'alue');
});

test('a tampered or wrongly-keyed envelope opens to NOTHING, never to a wrong value', () => {
  const envelope = seal('sk-abc', ENV);

  // A different encryption key (JWT_SECRET was rotated, or the row was copied between servers).
  const otherEnv = { AI_CONFIG_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64') };
  assert.equal(open(envelope, otherEnv), null);

  // A modified ciphertext. GCM is authenticated: this fails, it does not decrypt to garbage that
  // then gets sent to a vendor as if it were a key.
  const parts = envelope.split('.');
  const tampered = [parts[0], parts[1], parts[2], `${parts[3].slice(0, -2)}AA`].join('.');
  assert.equal(open(tampered, ENV), null);
});

test('the same key sealed twice produces different ciphertext (a fresh IV every time)', () => {
  assert.notEqual(seal('sk-abc', ENV), seal('sk-abc', ENV));
});

test('with no encryption secret at all, storing a key FAILS CLOSED', async () => {
  assert.equal(secretsAvailable({}), false);
  assert.throws(() => seal('sk-abc', {}), SecretUnavailableError);

  const service = new AiConfigService(makeRepo(), { env: {} });
  await assert.rejects(
    () => service.save(CONTEXT, 'openai', { apiKey: 'sk-abc' }),
    (error) => error.code === 'AI_SECRET_STORE_UNAVAILABLE' && error.status === 503
  );
});

test('JWT_ACCESS_SECRET is a real fallback — derived, not reused', () => {
  const env = { JWT_ACCESS_SECRET: 'a-long-random-signing-secret' };
  assert.equal(secretsAvailable(env), true);

  const envelope = seal('sk-abc', env);
  assert.equal(open(envelope, env), 'sk-abc');
  assert.ok(!envelope.includes('a-long-random-signing-secret'), 'the signing secret is not the key');
});

// --- the API surface --------------------------------------------------------

test('the API never returns a key — only whether there is one, and its last four characters', async () => {
  const service = new AiConfigService(makeRepo(), { env: ENV });
  await service.save(CONTEXT, 'openai', { apiKey: 'sk-live-abcd1234', model: 'gpt-4o' });

  const listed = await service.list(CONTEXT);
  const serialized = JSON.stringify(listed);

  assert.ok(!serialized.includes('sk-live-abcd1234'), 'the key itself is nowhere in the payload');
  assert.ok(!serialized.includes('apiKeyCiphertext'), 'and neither is the ciphertext');

  const openai = listed.providers.find((p) => p.provider === 'openai');
  assert.equal(openai.hasApiKey, true);
  assert.equal(openai.apiKeyLast4, '1234');
  assert.equal(openai.configured, true);
  assert.equal(openai.isDefault, true, 'the first provider connected becomes the default');
});

test('saving without an apiKey keeps the stored one — you can change the model without re-typing a secret', async () => {
  const repo = makeRepo();
  const service = new AiConfigService(repo, { env: ENV });

  await service.save(CONTEXT, 'openai', { apiKey: 'sk-original' });
  await service.save(CONTEXT, 'openai', { model: 'gpt-4o-mini' });

  const row = repo.store.get('openai');
  assert.equal(open(row.apiKeyCiphertext, ENV), 'sk-original', 'the key survived an unrelated edit');
  assert.equal(row.model, 'gpt-4o-mini');
});

test('clearApiKey destroys the key — that is the only way it leaves', async () => {
  const repo = makeRepo();
  const service = new AiConfigService(repo, { env: ENV });

  await service.save(CONTEXT, 'openai', { apiKey: 'sk-original' });
  await service.save(CONTEXT, 'openai', { clearApiKey: true });

  const row = repo.store.get('openai');
  assert.equal(row.apiKeyCiphertext, null);
  assert.equal(row.apiKeyLast4, null);
});

test('changing the configuration invalidates its last test result', async () => {
  const repo = makeRepo();
  const service = new AiConfigService(repo, { env: ENV, deps: { fetchImpl: fakeFetch({ choices: [{ message: { content: 'OK' } }] }) } });

  await service.save(CONTEXT, 'openai', { apiKey: 'sk-good' });
  const passed = await service.test(CONTEXT, 'openai');
  assert.equal(passed.ok, true);
  assert.equal(repo.store.get('openai').status, 'OK');

  // A different model has NOT been proven to work just because the previous one had.
  await service.save(CONTEXT, 'openai', { model: 'gpt-5-something' });
  assert.equal(repo.store.get('openai').status, 'UNKNOWN');
  assert.equal(repo.store.get('openai').lastTestedAt, null);
});

test('re-saving a tested provider without changing what gets called KEEPS the Connected status', async () => {
  // The "Save state" bug: an administrator connects and tests a provider (green), then saves an
  // innocuous change — temperature, or just re-saving — and the status wrongly resets to
  // "Not tested". Only a change to the CREDENTIALS or the endpoint should invalidate the test.
  const repo = makeRepo();
  const service = new AiConfigService(repo, {
    env: ENV,
    deps: { fetchImpl: fakeFetch({ choices: [{ message: { content: 'OK' } }] }) },
  });

  await service.save(CONTEXT, 'openai', { apiKey: 'sk-good', model: 'gpt-4o' });
  await service.test(CONTEXT, 'openai');
  assert.equal(repo.store.get('openai').status, 'OK');

  // Only temperature changed — the tested credentials are untouched.
  await service.save(CONTEXT, 'openai', { temperature: 0.2 });
  assert.equal(repo.store.get('openai').status, 'OK', 'the connection status survived an innocuous save');
  assert.ok(repo.store.get('openai').lastTestedAt, 'and so did the timestamp');

  // Re-saving the SAME model (no real change) also preserves it.
  await service.save(CONTEXT, 'openai', { model: 'gpt-4o' });
  assert.equal(repo.store.get('openai').status, 'OK', 're-saving identical settings is not a change');
});

// --- Test Connection --------------------------------------------------------

test('Test Connection reports a REAL failure in words an administrator can act on', async () => {
  const repo = makeRepo();
  const service = new AiConfigService(repo, {
    env: ENV,
    deps: { fetchImpl: fakeFetch({ error: { message: 'invalid api key' } }, { ok: false, status: 401 }) },
  });

  await service.save(CONTEXT, 'openai', { apiKey: 'sk-wrong' });
  const result = await service.test(CONTEXT, 'openai');

  assert.equal(result.ok, false);
  assert.match(result.message, /rejected the API key/i);
  assert.match(result.message, /401/);
  assert.equal(repo.store.get('openai').status, 'ERROR', 'and the failure is recorded, not forgotten');
});

test('Test Connection refuses to guess when the configuration is incomplete', async () => {
  const service = new AiConfigService(makeRepo(), { env: ENV });

  // Azure needs an endpoint and a deployment. Without them there is nothing to call.
  await service.save(CONTEXT, 'azure', { apiKey: 'az-key' });
  const result = await service.test(CONTEXT, 'azure');

  assert.equal(result.ok, false);
  assert.deepEqual(result.missing.sort(), ['deployment', 'endpoint']);
});

test('a not-yet-saved key can be tested — you find out it is wrong BEFORE committing it', async () => {
  const repo = makeRepo();
  const service = new AiConfigService(repo, {
    env: ENV,
    deps: { fetchImpl: fakeFetch({ choices: [{ message: { content: 'OK' } }] }) },
  });

  const result = await service.test(CONTEXT, 'openai', { apiKey: 'sk-typed-into-the-form' });

  assert.equal(result.ok, true);
  assert.equal(repo.store.size, 0, 'and nothing was persisted by testing it');
});

// --- resolution -------------------------------------------------------------

test('resolution order: the company default beats the environment', async () => {
  const repo = makeRepo();
  const service = new AiConfigService(repo, {
    env: { ...ENV, AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-from-the-server-env' },
  });

  await service.save(CONTEXT, 'claude', { apiKey: 'sk-ant-company', isDefault: true });
  const resolved = await service.resolve(CONTEXT);

  assert.equal(resolved.configured, true);
  assert.equal(resolved.provider, 'claude', "the company's own choice wins");
  assert.equal(resolved.source, 'company');
  assert.equal(resolved.config.claude.apiKey, 'sk-ant-company', 'and it is decrypted for use');
});

test('resolution order: with no company configuration, the environment still works (backward compatible)', async () => {
  const service = new AiConfigService(makeRepo(), {
    env: { ...ENV, AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-from-env' },
  });

  const resolved = await service.resolve(CONTEXT);

  assert.equal(resolved.configured, true);
  assert.equal(resolved.provider, 'openai');
  assert.equal(resolved.source, 'environment');
});

test('resolution order: with neither, the answer is NOTHING — and it says why', async () => {
  const service = new AiConfigService(makeRepo(), { env: ENV });
  const resolved = await service.resolve(CONTEXT);

  assert.equal(resolved.configured, false);
  assert.equal(resolved.provider, null);
  assert.match(resolved.reason, /no ai provider is connected/i);

  const status = await service.status(CONTEXT);
  assert.equal(status.configured, false);
  assert.ok(status.catalog.length >= 5, 'and the UI is told what it can connect');
});

test('a company default that is INCOMPLETE does not silently fall back to the environment', async () => {
  // The administrator chose Azure and half-configured it. Quietly running the environment's
  // OpenAI instead would bill the wrong account and send drawings to the wrong vendor — under a
  // configuration screen that says Azure. It refuses, and names the missing fields.
  const repo = makeRepo();
  const service = new AiConfigService(repo, {
    env: { ...ENV, AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-from-env' },
  });

  await service.save(CONTEXT, 'azure', { apiKey: 'az-key', isDefault: true });
  const resolved = await service.resolve(CONTEXT);

  assert.equal(resolved.configured, false);
  assert.equal(resolved.provider, 'azure');
  assert.match(resolved.reason, /missing: endpoint, deployment/i);
});

test('a stored key that will not decrypt reads as ABSENT, never as a wrong key', async () => {
  const repo = makeRepo();
  await new AiConfigService(repo, { env: ENV }).save(CONTEXT, 'openai', {
    apiKey: 'sk-abc',
    isDefault: true,
  });

  // The encryption secret changed underneath us.
  const rotated = new AiConfigService(repo, {
    env: { AI_CONFIG_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64') },
  });
  const resolved = await rotated.resolve(CONTEXT);

  assert.equal(resolved.configured, false, 'so the administrator is asked to re-enter it…');
  assert.match(resolved.reason, /missing: apiKey/i, '…rather than getting a 401 mid-analysis');
});

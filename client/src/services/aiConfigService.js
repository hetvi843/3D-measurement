// ASC 3D Takeoff — AI Configuration API client (Settings → AI Configuration).
//
// The browser NEVER sees an API key. It can SET one (write-only) and it can CLEAR one; it can
// never read one back. What comes down the wire is `hasApiKey` and the last four characters —
// enough to recognise the key you saved, useless to anyone who intercepts the response.

import { httpClient } from './httpClient';

export const aiConfigApi = {
  /**
   * The whole screen in one round-trip: the catalog of providers the platform supports, what this
   * company has connected, which is the default, and whether the server can store secrets at all.
   */
  async list() {
    const { data } = await httpClient.get('/ai/config');
    return data.data; // { secretsAvailable, providers: [...], defaultProvider }
  },

  /** Connect or update one provider. Omit `apiKey` to leave the stored one untouched. */
  async save(provider, body) {
    const { data } = await httpClient.put(`/ai/config/${provider}`, body);
    return data.data;
  },

  /** Disconnect it — and destroy the stored key with it. */
  async remove(provider) {
    const { data } = await httpClient.delete(`/ai/config/${provider}`);
    return data.data;
  },

  /** Make it the provider every analysis uses. */
  async setDefault(provider) {
    const { data } = await httpClient.post(`/ai/config/${provider}/default`);
    return data.data;
  },

  /**
   * Test Connection — a REAL call to the vendor, made by the server with the stored (or
   * just-typed) credentials. A failure comes back as `{ ok: false, message }`, not an exception:
   * "your key is wrong" is a successful test that says no.
   */
  async test(provider, overrides = {}) {
    const { data } = await httpClient.post(`/ai/config/${provider}/test`, overrides);
    return data.data; // { ok, message, model?, latencyMs? }
  },
};

/**
 * AI Skills (TASK 3) — the company's own markdown definitions of what it measures.
 *
 * Deliberately provider-agnostic all the way down the wire: a skill is `{ name, summary,
 * content, enabled }` and nothing else. Switching provider does not migrate them, and adding a
 * provider does not change them, because no vendor's format ever touches this shape.
 */
export const aiSkillsApi = {
  async list() {
    const { data } = await httpClient.get('/ai/skills');
    return data.data; // [{ id, name, summary, content, enabled, sortOrder, … }]
  },

  async create(body) {
    const { data } = await httpClient.post('/ai/skills', body);
    return data.data;
  },

  /** Partial: enabling/disabling a skill sends one field, not the whole definition. */
  async update(id, body) {
    const { data } = await httpClient.put(`/ai/skills/${id}`, body);
    return data.data;
  },

  async remove(id) {
    const { data } = await httpClient.delete(`/ai/skills/${id}`);
    return data.data;
  },
};

export default aiConfigApi;

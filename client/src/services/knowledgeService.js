// ASC 3D Takeoff — SCOUT / Knowledge API client.
//
// The central knowledge repository, from the browser. Every module that needs to KNOW something
// (rather than measure it) comes through here — Takeoff today, JANUS tomorrow.

import { httpClient } from './httpClient';

export const knowledgeApi = {
  /** What SCOUT can do right now: retrieval always, synthesis only with a provider connected. */
  async status() {
    const { data } = await httpClient.get('/knowledge/status');
    return data.data;
  },

  // --- sources ---------------------------------------------------------------

  async listSources(params = {}) {
    const { data } = await httpClient.get('/knowledge/sources', { params });
    return data.data ?? [];
  },

  async createSource(body) {
    const { data } = await httpClient.post('/knowledge/sources', body);
    return data.data;
  },

  async updateSource(id, body) {
    const { data } = await httpClient.put(`/knowledge/sources/${id}`, body);
    return data.data;
  },

  // Archive a source (soft-delete): it and its documents are preserved, just hidden and no longer
  // retrieved. The endpoint is DELETE for compatibility, but nothing is physically removed.
  async archiveSource(id) {
    const { data } = await httpClient.delete(`/knowledge/sources/${id}`);
    return data.data;
  },

  async restoreSource(id) {
    const { data } = await httpClient.post(`/knowledge/sources/${id}/restore`, {});
    return data.data;
  },

  // --- documents -------------------------------------------------------------

  async listDocuments(params = {}) {
    const { data } = await httpClient.get('/knowledge/documents', { params });
    return data.data ?? [];
  },

  /**
   * Ingest a document into a source: extract → chunk → index, server-side, in one transaction.
   * `body` carries either `content` (a base64 data URL) or `text`.
   */
  async ingest(sourceId, body) {
    const { data } = await httpClient.post(`/knowledge/sources/${sourceId}/documents`, body);
    return data.data;
  },

  async deleteDocument(id) {
    const { data } = await httpClient.delete(`/knowledge/documents/${id}`);
    return data.data;
  },

  // --- retrieval -------------------------------------------------------------

  /** Ranked, CITED passages. Needs no AI provider — retrieval is Postgres, not a model. */
  async search(q, params = {}) {
    const { data } = await httpClient.get('/knowledge/search', { params: { q, ...params } });
    return data.data ?? [];
  },

  /**
   * Ask SCOUT. With a provider connected it writes an answer grounded in the passages it
   * retrieved and cites them; without one it returns the passages and says it cannot write the
   * answer up. It never composes an answer it did not retrieve the evidence for.
   */
  async ask(body) {
    const { data } = await httpClient.post('/knowledge/ask', body);
    return data.data; // { answer, grounded, citations, synthesis }
  },
};

/** A File → the base64 data URL the ingest endpoint takes. */
export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

export default knowledgeApi;

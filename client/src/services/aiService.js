// ASC 3D Takeoff — AI subsystem API client.
//
// Thin wrappers over /api/ai, all through httpClient so they carry the bearer token and the
// tenant header and participate in silent refresh. No prompt, no provider name and no model id
// appears anywhere in the frontend — the client asks for an analysis and renders proposals; WHO
// answered is entirely a server-side environment concern (TASK 7 / TASK 16).

import { httpClient } from './httpClient';

export const aiApi = {
  /** What the AI subsystem can currently do. Credential-free — booleans only. */
  async status() {
    const { data } = await httpClient.get('/ai/status');
    return data.data;
  },

  /** Ontology + knowledge + status in one round-trip (everything the review UI needs). */
  async context(projectId) {
    const { data } = await httpClient.get(`/ai/projects/${projectId}/context`);
    return data.data;
  },

  /**
   * Analyse one page.
   * @param {object} body { projectId, drawingId, pageClientId, pageNumber, image, imageRegion,
   *                        pageSize, textBlocks, segments, blueprintRegion, legendRegion }
   */
  async analyze(body) {
    const { data } = await httpClient.post('/ai/analyze', body);
    return data.data;
  },

  async getRun(runId) {
    const { data } = await httpClient.get(`/ai/runs/${runId}`);
    return data.data;
  },

  async listProposals(projectId, params = {}) {
    const { data } = await httpClient.get(`/ai/projects/${projectId}/proposals`, { params });
    return data.data ?? [];
  },

  /** Reshape / rename / reclassify a proposal (TASK 15 — everything stays editable). */
  async updateProposal(proposalId, body) {
    const { data } = await httpClient.put(`/ai/proposals/${proposalId}`, body);
    return data.data;
  },

  /**
   * Approve or reject. `force` is only ever set when the user has opened a LOW-confidence
   * proposal and approved it individually (TASK 14).
   * @returns {{ updated, measurementSeeds }} the seeds are what the client turns into
   *          measurements through the existing measurement engine.
   */
  async review(projectId, proposalIds, action, force = false) {
    const { data } = await httpClient.post('/ai/review', { projectId, proposalIds, action, force });
    return data.data;
  },

  /** Record which measurement each approved proposal became (Blueprint → Measurement). */
  async attachMeasurements(projectId, links) {
    const { data } = await httpClient.post('/ai/measurements', { projectId, links });
    return data.data;
  },

  /** A correction teaches the project, and returns the similar spaces it now applies to. */
  async learn(projectId, correction) {
    const { data } = await httpClient.post('/ai/learn', { projectId, correction });
    return data.data;
  },

  /** Apply a learned mapping to the similar proposals the user approved. */
  async applySimilar(projectId, proposalIds, buildingElementTypeId, buildingElementSubtypeId = null) {
    const { data } = await httpClient.post('/ai/learn/apply', {
      projectId,
      proposalIds,
      buildingElementTypeId,
      buildingElementSubtypeId,
    });
    return data.data;
  },

  // --- Project Knowledge (TASK 5/6) -----------------------------------------

  async getKnowledge(projectId) {
    const { data } = await httpClient.get(`/ai/projects/${projectId}/knowledge`);
    return data.data;
  },

  async getKnowledgeMarkdown(projectId) {
    const { data } = await httpClient.get(`/ai/projects/${projectId}/knowledge.md`, {
      responseType: 'text',
    });
    return data;
  },

  async updateKnowledge(projectId, knowledge) {
    const { data } = await httpClient.put(`/ai/projects/${projectId}/knowledge`, knowledge);
    return data.data;
  },

  async updateKnowledgeMarkdown(projectId, markdown) {
    const { data } = await httpClient.put(`/ai/projects/${projectId}/knowledge/markdown`, { markdown });
    return data.data;
  },

  /** Merge detected legend entries into knowledge. `approve` only when the user pressed Approve. */
  async mergeLegend(projectId, entries, approve = false) {
    const { data } = await httpClient.post(`/ai/projects/${projectId}/knowledge/legend`, {
      entries,
      approve,
    });
    return data.data;
  },
};

/**
 * Fetch a page's persisted vector data (its text layer + wall lines), captured at upload.
 * Returns nulls for a scanned page, which has none — the server then falls back to OCR.
 */
export async function fetchPageVectors(vectorsKey) {
  if (!vectorsKey) return { textBlocks: [], segments: [] };
  try {
    const { data } = await httpClient.get(`/files/${vectorsKey}`);
    return {
      textBlocks: Array.isArray(data?.textBlocks) ? data.textBlocks : [],
      segments: Array.isArray(data?.segments) ? data.segments : [],
    };
  } catch (error) {
    console.warn('[ai] page vectors unavailable:', error?.message);
    return { textBlocks: [], segments: [] };
  }
}

export default aiApi;

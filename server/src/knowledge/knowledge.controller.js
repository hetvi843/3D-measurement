// ASC 3D Takeoff — Knowledge / SCOUT HTTP controller.
//
// The only layer that touches Express req/res for the knowledge subsystem. Reads the tenant
// context + the validated DTOs, delegates to KnowledgeService / ScoutAgent, shapes the response.

import { knowledgeService } from '../services/KnowledgeService.js';
import { scoutAgent } from '../services/ScoutAgent.js';

export const knowledgeController = {
  // GET /knowledge/status — what SCOUT can do right now. Retrieval always; synthesis only with a
  // connected provider, and it says so rather than degrading silently.
  async status(req, res) {
    res.status(200).json({ data: await scoutAgent.status(req.tenant) });
  },

  // --- sources ---------------------------------------------------------------

  async listSources(req, res) {
    const data = await knowledgeService.listSources(req.tenant, req.query);
    res.status(200).json({ data });
  },

  async createSource(req, res) {
    const data = await knowledgeService.createSource(req.tenant, req.body);
    res.status(201).json({ data });
  },

  async updateSource(req, res) {
    const data = await knowledgeService.updateSource(req.tenant, req.params.id, req.body);
    res.status(200).json({ data });
  },

  // Archive, not delete — the source and its knowledge are preserved, just hidden until restored.
  async archiveSource(req, res) {
    const data = await knowledgeService.archiveSource(req.tenant, req.params.id);
    res.status(200).json({ data });
  },

  async restoreSource(req, res) {
    const data = await knowledgeService.restoreSource(req.tenant, req.params.id);
    res.status(200).json({ data });
  },

  // --- documents -------------------------------------------------------------

  async listDocuments(req, res) {
    const data = await knowledgeService.listDocuments(req.tenant, req.query);
    res.status(200).json({ data });
  },

  // POST /knowledge/sources/:id/documents — extract → chunk → index, in one transaction.
  async ingest(req, res) {
    const data = await knowledgeService.ingest(req.tenant, req.params.id, req.body);
    res.status(201).json({ data });
  },

  async deleteDocument(req, res) {
    const data = await knowledgeService.deleteDocument(req.tenant, req.params.id);
    res.status(200).json({ data });
  },

  // --- retrieval -------------------------------------------------------------

  // GET /knowledge/search — ranked, CITED passages. The interface Takeoff (and later JANUS) uses.
  async search(req, res) {
    const data = await knowledgeService.search(req.tenant, {
      query: req.query.q,
      projectId: req.query.projectId ?? null,
      sourceIds: req.query.sourceIds ?? null,
      types: req.query.types ?? null,
      limit: req.query.limit ?? 8,
    });
    res.status(200).json({ data });
  },

  // POST /knowledge/ask — SCOUT answers, grounded in the passages it retrieved. With no provider
  // connected it returns the passages and says it cannot write the answer. It never composes one.
  async ask(req, res) {
    const data = await scoutAgent.ask(req.tenant, req.body);
    res.status(200).json({ data });
  },

  // GET /knowledge/projects/:projectId/context — the ONE call a module makes to get everything it
  // needs to know about a project: its curated legend/rules, and the sources it can retrieve from.
  async projectContext(req, res) {
    const data = await knowledgeService.projectContext(req.tenant, req.params.projectId);
    res.status(200).json({ data });
  },
};

export default knowledgeController;

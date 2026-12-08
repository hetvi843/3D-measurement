// ASC 3D Takeoff — AI HTTP controller.
//
// The only layer that touches Express req/res for the AI subsystem. Reads the tenant context
// (req.tenant) + the validated DTOs, delegates to AiService / ProjectKnowledgeService, shapes
// the response. No business logic, no prompts, no provider knowledge.

import { aiService } from '../services/AiService.js';
import { aiConfigService } from '../services/AiConfigService.js';
import { projectKnowledgeService } from '../services/ProjectKnowledgeService.js';

export const aiController = {
  // GET /ai/status — what the AI subsystem can currently do FOR THIS TENANT. Credential-free by
  // construction: booleans, names and a reason, never a key. `configured: false` is a normal
  // answer and the UI renders an empty state from it.
  async status(req, res) {
    res.status(200).json({ data: await aiService.status(req.tenant) });
  },

  // --- Settings → AI Configuration (administrators) --------------------------

  // GET /ai/config — the catalog + what this company has connected. No secrets, ever.
  async listConfig(req, res) {
    res.status(200).json({ data: await aiConfigService.list(req.tenant) });
  },

  // PUT /ai/config/:provider — connect or update one provider.
  async saveConfig(req, res) {
    const data = await aiConfigService.save(req.tenant, req.params.provider, req.body);
    res.status(200).json({ data });
  },

  // DELETE /ai/config/:provider — disconnect it (and destroy its stored key).
  async removeConfig(req, res) {
    const data = await aiConfigService.remove(req.tenant, req.params.provider);
    res.status(200).json({ data });
  },

  // POST /ai/config/:provider/default — make it the provider analyses use.
  async setDefaultConfig(req, res) {
    const data = await aiConfigService.setDefault(req.tenant, req.params.provider);
    res.status(200).json({ data });
  },

  // POST /ai/config/:provider/test — a REAL call to the vendor. A failure is a 200 with
  // `ok: false` and a readable reason: "your key is wrong" is a successful test that says no.
  async testConfig(req, res) {
    const data = await aiConfigService.test(req.tenant, req.params.provider, req.body || {});
    res.status(200).json({ data });
  },

  // --- AI Skills (TASK 3) ----------------------------------------------------
  //
  // Markdown definitions this company's analyses read as extra context. Provider-independent:
  // nothing in this module, or below it, knows which vendor will consume them.

  // GET /ai/skills
  async listSkills(req, res) {
    res.status(200).json({ data: await aiConfigService.listSkills(req.tenant) });
  },

  // POST /ai/skills
  async createSkill(req, res) {
    const data = await aiConfigService.createSkill(req.tenant, req.body);
    res.status(201).json({ data });
  },

  // PUT /ai/skills/:id — edit, or simply enable/disable it.
  async updateSkill(req, res) {
    const data = await aiConfigService.updateSkill(req.tenant, req.params.id, req.body);
    res.status(200).json({ data });
  },

  // DELETE /ai/skills/:id
  async removeSkill(req, res) {
    const data = await aiConfigService.removeSkill(req.tenant, req.params.id);
    res.status(200).json({ data });
  },

  // GET /ai/projects/:projectId/context — ontology + knowledge + status in one round-trip.
  async context(req, res) {
    const data = await aiService.context(req.tenant, req.params.projectId);
    res.status(200).json({ data });
  },

  // POST /ai/analyze — run the pipeline for one page.
  async analyze(req, res) {
    const data = await aiService.analyze(req.tenant, req.body);
    res.status(201).json({ data });
  },

  // GET /ai/runs/:id
  async getRun(req, res) {
    const data = await aiService.getRun(req.tenant, req.params.id);
    res.status(200).json({ data });
  },

  // GET /ai/projects/:projectId/runs
  async listRuns(req, res) {
    const data = await aiService.listRuns(req.tenant, req.params.projectId, req.query);
    res.status(200).json({ data });
  },

  // GET /ai/projects/:projectId/proposals
  async listProposals(req, res) {
    const data = await aiService.listProposals(req.tenant, req.params.projectId, req.query);
    res.status(200).json({ data });
  },

  // PUT /ai/proposals/:id — reshape / rename / reclassify (TASK 15).
  async updateProposal(req, res) {
    const data = await aiService.updateProposal(req.tenant, req.params.id, req.body);
    res.status(200).json({ data });
  },

  // POST /ai/review — approve or reject (TASK 9's gate).
  async review(req, res) {
    const { projectId, ...rest } = req.body;
    const data = await aiService.review(req.tenant, projectId, rest);
    res.status(200).json({ data });
  },

  // POST /ai/measurements — record which measurement each approved proposal became.
  async attachMeasurements(req, res) {
    const data = await aiService.attachMeasurements(req.tenant, req.body.projectId, req.body.links);
    res.status(200).json({ data });
  },

  // POST /ai/learn — a correction teaches the project (TASK 11).
  async learn(req, res) {
    const data = await aiService.learn(req.tenant, req.body.projectId, req.body.correction);
    res.status(200).json({ data });
  },

  // POST /ai/learn/apply — apply a learned mapping to the similar proposals the user approved.
  async applySimilar(req, res) {
    const { projectId, ...rest } = req.body;
    const data = await aiService.applySimilar(req.tenant, projectId, rest);
    res.status(200).json({ data });
  },

  // --- Project Knowledge (TASK 5) -------------------------------------------

  // GET /ai/projects/:projectId/knowledge
  async getKnowledge(req, res) {
    const data = await projectKnowledgeService.get(req.tenant, req.params.projectId);
    res.status(200).json({ data });
  },

  // GET /ai/projects/:projectId/knowledge.md — the human face of the same document.
  async getKnowledgeMarkdown(req, res) {
    const markdown = await projectKnowledgeService.getMarkdown(req.tenant, req.params.projectId);
    res.type('text/markdown; charset=utf-8').status(200).send(markdown);
  },

  // PUT /ai/projects/:projectId/knowledge
  async updateKnowledge(req, res) {
    const data = await projectKnowledgeService.update(req.tenant, req.params.projectId, req.body);
    res.status(200).json({ data });
  },

  // PUT /ai/projects/:projectId/knowledge/markdown
  async updateKnowledgeMarkdown(req, res) {
    const data = await projectKnowledgeService.updateFromMarkdown(
      req.tenant,
      req.params.projectId,
      req.body.markdown
    );
    res.status(200).json({ data });
  },

  // POST /ai/projects/:projectId/knowledge/legend — merge detected entries (TASK 6).
  async mergeLegend(req, res) {
    const data = await projectKnowledgeService.mergeDetectedLegend(
      req.tenant,
      req.params.projectId,
      req.body.entries,
      { approve: req.body.approve }
    );
    res.status(200).json({ data });
  },
};

export default aiController;

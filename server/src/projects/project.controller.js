// ASC 3D Takeoff — Project HTTP controller.
//
// The only layer that touches Express req/res for the Project module. It reads the tenant
// context (req.tenant, set by resolveTenant) and the validated DTO (req.body / req.query /
// req.params, normalized by the validate middleware), delegates to ProjectService, and
// shapes the HTTP response. No business logic lives here.

import { projectService } from '../services/ProjectService.js';

export const projectController = {
  // GET /projects
  async list(req, res) {
    const result = await projectService.list(req.tenant, req.query);
    res.status(200).json(result); // { data: [...], pagination: {...} }
  },

  // GET /projects/:id
  async getOne(req, res) {
    const project = await projectService.getById(req.tenant, req.params.id);
    res.status(200).json({ data: project });
  },

  // GET /projects/:id/tenant  → { id, name, companyId }. Lets a SUPER_ADMIN resolve which
  // company owns a project so the client can adopt it and open a cross-company project (P1).
  async resolveTenant(req, res) {
    const info = await projectService.resolveTenant(req.tenant, req.params.id);
    res.status(200).json({ data: info });
  },

  // GET /projects/:id/activity  → chronological, newest-first timeline of events.
  async activity(req, res) {
    const events = await projectService.getActivity(req.tenant, req.params.id);
    res.status(200).json({ data: events });
  },

  // POST /projects
  async create(req, res) {
    const project = await projectService.create(req.tenant, req.body);
    res
      .status(201)
      .location(`/projects/${project.id}`)
      .json({ data: project });
  },

  // PUT /projects/:id
  async update(req, res) {
    const project = await projectService.update(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: project });
  },

  // DELETE /projects/:id  (archive — soft-delete, preserved and recoverable)
  async remove(req, res) {
    await projectService.remove(req.tenant, req.params.id);
    res.status(204).end();
  },

  // POST /projects/:id/restore  (restore an archived project)
  async restore(req, res) {
    const project = await projectService.restore(req.tenant, req.params.id);
    res.status(200).json({ data: project });
  },
};

export default projectController;

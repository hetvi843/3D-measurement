// ASC 3D Takeoff — Asset HTTP controller.
//
// The only layer that touches Express req/res for the Asset module. It reads the tenant
// context (req.tenant, set by resolveTenant) and the validated DTO (req.body / req.query /
// req.params, normalized by the validate middleware), delegates to AssetService, and
// shapes the HTTP response. No business logic lives here.

import { assetService } from '../services/AssetService.js';

export const assetController = {
  // GET /assets
  async list(req, res) {
    const result = await assetService.list(req.tenant, req.query);
    res.status(200).json(result); // { data: [...], pagination: {...} }
  },

  // GET /assets/categories  — read-only Asset Category lookup (for create/edit forms)
  async listCategories(req, res) {
    const result = await assetService.listCategories(req.tenant);
    res.status(200).json(result); // { data: [...] }
  },

  // GET /assets/:id
  async getOne(req, res) {
    const asset = await assetService.getById(req.tenant, req.params.id);
    res.status(200).json({ data: asset });
  },

  // POST /assets
  async create(req, res) {
    const asset = await assetService.create(req.tenant, req.body);
    res.status(201).location(`/assets/${asset.id}`).json({ data: asset });
  },

  // PUT /assets/:id
  async update(req, res) {
    const asset = await assetService.update(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: asset });
  },

  // DELETE /assets/:id  (soft delete)
  async remove(req, res) {
    await assetService.remove(req.tenant, req.params.id);
    res.status(204).end();
  },

  // GET /assets/:id/events  — lifecycle history
  async listEvents(req, res) {
    const result = await assetService.listEvents(req.tenant, req.params.id, req.query);
    res.status(200).json(result); // { data: [...] }
  },

  // POST /assets/:id/events  — record a lifecycle event
  async recordEvent(req, res) {
    const event = await assetService.recordEvent(req.tenant, req.params.id, req.body);
    res.status(201).json({ data: event });
  },
};

export default assetController;

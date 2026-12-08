// ASC 3D Takeoff — Asset lookup HTTP controller.
//
// Thin Express layer for the configurable asset lookups (Category / Type / Condition /
// Manufacturer). Reads the tenant context (req.tenant) + the `:kind` URL segment and
// delegates to AssetLookupService. Validation of the body happens in the service (the schema
// depends on `:kind`), so no per-route validate middleware is needed for the body.

import { assetLookupService } from '../services/AssetLookupService.js';

export const assetLookupController = {
  // GET /asset-lookups/:kind  (optional ?parentId= to scope a hierarchical lookup, e.g. subtypes)
  async list(req, res) {
    const result = await assetLookupService.list(req.tenant, req.params.kind, {
      parentId: req.query.parentId,
    });
    res.status(200).json(result); // { data: [...] }
  },

  // POST /asset-lookups/:kind
  async create(req, res) {
    const row = await assetLookupService.create(req.tenant, req.params.kind, req.body);
    res.status(201).json({ data: row });
  },

  // PUT /asset-lookups/:kind/:id
  async update(req, res) {
    const row = await assetLookupService.update(req.tenant, req.params.kind, req.params.id, req.body);
    res.status(200).json({ data: row });
  },

  // DELETE /asset-lookups/:kind/:id
  async remove(req, res) {
    await assetLookupService.remove(req.tenant, req.params.kind, req.params.id);
    res.status(204).end();
  },
};

export default assetLookupController;

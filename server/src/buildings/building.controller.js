// ASC 3D Takeoff — Building HTTP controller.
//
// The only layer that touches Express req/res for the Building module. It reads the
// tenant context (req.tenant, set by resolveTenant) and the validated DTO (req.body /
// req.query / req.params, normalized by the validate middleware), delegates to
// BuildingService, and shapes the HTTP response. No business logic lives here.

import { buildingService } from '../services/BuildingService.js';

export const buildingController = {
  // GET /buildings
  async list(req, res) {
    const result = await buildingService.list(req.tenant, req.query);
    res.status(200).json(result); // { data: [...], pagination: {...} }
  },

  // GET /buildings/:id
  async getOne(req, res) {
    const building = await buildingService.getById(req.tenant, req.params.id);
    res.status(200).json({ data: building });
  },

  // POST /buildings
  async create(req, res) {
    const building = await buildingService.create(req.tenant, req.body);
    res
      .status(201)
      .location(`/buildings/${building.id}`)
      .json({ data: building });
  },

  // PUT /buildings/:id
  async update(req, res) {
    const building = await buildingService.update(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: building });
  },

  // DELETE /buildings/:id  (soft delete)
  async remove(req, res) {
    await buildingService.remove(req.tenant, req.params.id);
    res.status(204).end();
  },
};

export default buildingController;

// ASC 3D Takeoff — Takeoff HTTP controller.
//
// The only layer that touches Express req/res for the takeoff persistence module. Reads
// the tenant context (req.tenant) + validated DTOs, delegates to TakeoffService, shapes the
// response. No business logic here.

import { takeoffService } from '../services/TakeoffService.js';

export const takeoffController = {
  // GET /projects/:id/takeoff?drawingId=<uuid>
  async getDocument(req, res) {
    const doc = await takeoffService.getDocument(
      req.tenant,
      req.params.id,
      req.query.drawingId || null
    );
    res.status(200).json({ data: doc });
  },

  // POST /projects/:id/drawings
  async createDrawing(req, res) {
    const drawing = await takeoffService.createDrawing(req.tenant, req.params.id, req.body);
    res.status(201).json({ data: drawing });
  },

  // POST /projects/:id/drawings/:drawingId/pages
  // POST /projects/:id/drawings/:drawingId/vectors — re-extract this drawing's vector line work
  // from its (re-attached) source PDF. The fix for "no vector line work available" on a drawing
  // that predates vector extraction: measurements, rooms and assets are untouched.
  async reextractVectors(req, res) {
    const data = await takeoffService.reextractVectors(
      req.tenant,
      req.params.id,
      req.params.drawingId,
      req.body
    );
    res.status(200).json({ data });
  },

  async addPage(req, res) {
    const page = await takeoffService.addPage(
      req.tenant,
      req.params.id,
      req.params.drawingId,
      req.body
    );
    res.status(201).json({ data: page });
  },

  // PUT /projects/:id/drawings/:drawingId
  async updateDrawing(req, res) {
    const drawing = await takeoffService.updateDrawing(
      req.tenant,
      req.params.id,
      req.params.drawingId,
      req.body
    );
    res.status(200).json({ data: drawing });
  },

  // DELETE /projects/:id/drawings/:drawingId  (archive — soft-delete, files preserved)
  async deleteDrawing(req, res) {
    await takeoffService.deleteDrawing(req.tenant, req.params.id, req.params.drawingId);
    res.status(204).end();
  },

  // POST /projects/:id/drawings/:drawingId/restore  (restore an archived drawing)
  async restoreDrawing(req, res) {
    const drawing = await takeoffService.restoreDrawing(req.tenant, req.params.id, req.params.drawingId);
    res.status(200).json({ data: drawing });
  },

  // PUT /projects/:id/rooms
  async saveRooms(req, res) {
    const result = await takeoffService.saveRooms(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: result });
  },

  // PUT /projects/:id/pages
  async savePages(req, res) {
    const result = await takeoffService.savePages(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: result });
  },

  // PUT /projects/:id/materials
  async saveMaterials(req, res) {
    const result = await takeoffService.saveMaterials(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: result });
  },

  // PUT /projects/:id/scene
  async saveScene(req, res) {
    const scene = await takeoffService.saveScene(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: scene });
  },
};

export default takeoffController;

// ASC 3D Takeoff — Reserve Fund HTTP controller.
//
// The only layer that touches Express req/res for the Reserve Fund module. It reads the
// tenant context (req.tenant, set by resolveTenant) and the validated DTO (req.body /
// req.query / req.params, normalized by the validate middleware), delegates to
// ReserveFundService, and shapes the HTTP response. No business logic lives here.

import { reserveFundService } from '../services/ReserveFundService.js';

export const reserveFundController = {
  // GET /reserve-funds
  async list(req, res) {
    const result = await reserveFundService.list(req.tenant, req.query);
    res.status(200).json(result); // { data: [...], pagination: {...} }
  },

  // GET /reserve-funds/:id
  async getOne(req, res) {
    const plan = await reserveFundService.getById(req.tenant, req.params.id);
    res.status(200).json({ data: plan });
  },

  // POST /reserve-funds
  async create(req, res) {
    const plan = await reserveFundService.create(req.tenant, req.body);
    res.status(201).location(`/reserve-funds/${plan.id}`).json({ data: plan });
  },

  // PUT /reserve-funds/:id
  async update(req, res) {
    const plan = await reserveFundService.update(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: plan });
  },

  // DELETE /reserve-funds/:id  (archive — soft-delete, preserved and recoverable)
  async remove(req, res) {
    await reserveFundService.remove(req.tenant, req.params.id);
    res.status(204).end();
  },

  // POST /reserve-funds/:id/restore  (restore an archived plan)
  async restore(req, res) {
    const plan = await reserveFundService.restore(req.tenant, req.params.id);
    res.status(200).json({ data: plan });
  },

  // -- Reserve Fund Items ----------------------------------------------------

  // GET /reserve-funds/:id/items
  async listItems(req, res) {
    const result = await reserveFundService.listItems(req.tenant, req.params.id, req.query);
    res.status(200).json(result);
  },

  // POST /reserve-funds/:id/items
  async createItem(req, res) {
    const item = await reserveFundService.createItem(req.tenant, req.params.id, req.body);
    res
      .status(201)
      .location(`/reserve-funds/${req.params.id}/items/${item.id}`)
      .json({ data: item });
  },

  // PUT /reserve-funds/:id/items/:itemId
  async updateItem(req, res) {
    const item = await reserveFundService.updateItem(
      req.tenant,
      req.params.id,
      req.params.itemId,
      req.body
    );
    res.status(200).json({ data: item });
  },

  // DELETE /reserve-funds/:id/items/:itemId
  async removeItem(req, res) {
    await reserveFundService.removeItem(req.tenant, req.params.id, req.params.itemId);
    res.status(204).end();
  },

  // -- Generation + forecast -------------------------------------------------

  // POST /reserve-funds/:id/generate  (build items from the building's assets)
  async generate(req, res) {
    const result = await reserveFundService.generate(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: result });
  },

  // GET /reserve-funds/:id/forecast  (year-by-year funding projection)
  async forecast(req, res) {
    const result = await reserveFundService.forecast(req.tenant, req.params.id, req.query);
    res.status(200).json({ data: result });
  },

  // -- Spreadsheet import + AI analysis --------------------------------------

  // POST /reserve-funds/:id/import  (parse an uploaded spreadsheet, analyse it, store on the plan)
  async importSpreadsheet(req, res) {
    const plan = await reserveFundService.importSpreadsheet(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: plan });
  },

  // POST /reserve-funds/:id/analyze-import  (re-run the analysis, e.g. after connecting AI)
  async analyzeImport(req, res) {
    const plan = await reserveFundService.analyzeImport(req.tenant, req.params.id);
    res.status(200).json({ data: plan });
  },
};

export default reserveFundController;

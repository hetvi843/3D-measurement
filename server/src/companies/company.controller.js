// ASC 3D Takeoff — Company HTTP controller (SUPER_ADMIN Company Management).
//
// Thin HTTP layer. Reads the authenticated principal (req.auth) + validated DTO and delegates
// to CompanyService. No business logic here. The service derives its own (global, unscoped)
// super-admin TenantContext from the principal, so this module does NOT use resolveTenant.

import { companyService } from '../services/CompanyService.js';

export const companyController = {
  // GET /companies — WITHOUT a `page` param → full flat list (pickers); WITH one → paginated
  // management envelope. Both keep the response under `data` so existing pickers still work.
  async list(req, res) {
    if (req.query.page === undefined) {
      const companies = await companyService.listAll(req.auth);
      return res.status(200).json({ data: companies });
    }
    const result = await companyService.list(req.auth, req.query);
    return res.status(200).json(result); // { data: [...], pagination: {...} }
  },

  // GET /companies/:id
  async getOne(req, res) {
    const company = await companyService.getById(req.auth, req.params.id);
    res.status(200).json({ data: company });
  },

  // POST /companies
  async create(req, res) {
    const company = await companyService.create(req.auth, req.body);
    res.status(201).location(`/companies/${company.id}`).json({ data: company });
  },

  // PUT /companies/:id
  async update(req, res) {
    const company = await companyService.update(req.auth, req.params.id, req.body);
    res.status(200).json({ data: company });
  },

  // PATCH /companies/:id/status
  async setStatus(req, res) {
    const company = await companyService.setStatus(req.auth, req.params.id, req.body.status);
    res.status(200).json({ data: company });
  },

  // DELETE /companies/:id (soft delete)
  async remove(req, res) {
    await companyService.remove(req.auth, req.params.id);
    res.status(204).end();
  },
};

export default companyController;

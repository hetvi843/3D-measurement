// ASC 3D Takeoff — User Management HTTP controller.
//
// The only layer that touches Express req/res for the User Management module. It reads the
// authenticated principal (req.auth, set by `authenticate`) and the validated DTO (body /
// query / params, normalized by `validate`), delegates to UserManagementService, and shapes
// the HTTP response. No business logic here.
//
// The service derives its own TenantContext from req.auth (global for SUPER_ADMIN, scoped
// for COMPANY_ADMIN), mirroring CompanyService — so this module does NOT use resolveTenant.

import { userManagementService } from '../services/UserManagementService.js';

export const userController = {
  // GET /users
  async list(req, res) {
    const result = await userManagementService.list(req.auth, req.query);
    res.status(200).json(result); // { data: [...], pagination: {...} }
  },

  // GET /users/:id
  async getOne(req, res) {
    const user = await userManagementService.getById(req.auth, req.params.id);
    res.status(200).json({ data: user });
  },

  // POST /users → { data: user, temporaryPassword? , invited? }
  async create(req, res) {
    const result = await userManagementService.create(req.auth, req.body);
    res
      .status(201)
      .location(`/users/${result.user.id}`)
      .json({ data: result.user, ...extractPasswordMeta(result) });
  },

  // PUT /users/:id
  async update(req, res) {
    const user = await userManagementService.update(req.auth, req.params.id, req.body);
    res.status(200).json({ data: user });
  },

  // PATCH /users/:id/status
  async setStatus(req, res) {
    const user = await userManagementService.setStatus(
      req.auth,
      req.params.id,
      req.body.isActive
    );
    res.status(200).json({ data: user });
  },

  // POST /users/:id/reset-password → { temporaryPassword } | { updated: true } | { sent: true }
  async resetPassword(req, res) {
    const result = await userManagementService.resetPassword(
      req.auth,
      req.params.id,
      req.body.mode,
      req.body.password ?? null
    );
    res.status(200).json(result);
  },

  // DELETE /users/:id (soft delete)
  async remove(req, res) {
    await userManagementService.remove(req.auth, req.params.id);
    res.status(204).end();
  },
};

// Pass through the one-time password metadata (temporaryPassword / invited) without
// re-emitting the `user` object the caller already gets under `data`.
function extractPasswordMeta({ temporaryPassword, invited }) {
  return {
    ...(temporaryPassword ? { temporaryPassword } : {}),
    ...(invited ? { invited: true } : {}),
  };
}

export default userController;

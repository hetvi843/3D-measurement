// ASC 3D Takeoff — Company Management router (SUPER_ADMIN only).
//
// Self-contained: authenticate → requireRole(SUPER_ADMIN) → per-route validation → handler →
// own error handler. resolveTenant is intentionally NOT applied: CompanyService builds an
// unscoped super-admin context itself so every operation is global, regardless of any
// X-Company-Id header. Company is the tenant ROOT; only a SUPER_ADMIN may manage tenants.
//
//   GET    /companies              list (flat when no ?page, else paginated)
//   GET    /companies/:id          read one
//   POST   /companies              create
//   PUT    /companies/:id          update
//   PATCH  /companies/:id/status   activate / deactivate / suspend
//   DELETE /companies/:id          soft delete
//
// Reuses the existing auth + role middleware unchanged.

import { Router } from 'express';
import { companyController } from '../companies/company.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createCompanySchema,
  updateCompanySchema,
  updateCompanyStatusSchema,
  companyIdParamSchema,
  listCompaniesQuerySchema,
} from '../validators/company.dto.js';

export const companyRouter = Router();

// Every company route is SUPER_ADMIN only (Company = tenant root).
companyRouter.use(authenticate, requireRole('SUPER_ADMIN'));

companyRouter.get(
  '/',
  validate(listCompaniesQuerySchema, 'query'),
  asyncHandler(companyController.list)
);

companyRouter.get(
  '/:id',
  validate(companyIdParamSchema, 'params'),
  asyncHandler(companyController.getOne)
);

companyRouter.post('/', validate(createCompanySchema), asyncHandler(companyController.create));

companyRouter.put(
  '/:id',
  validate(companyIdParamSchema, 'params'),
  validate(updateCompanySchema),
  asyncHandler(companyController.update)
);

companyRouter.patch(
  '/:id/status',
  validate(companyIdParamSchema, 'params'),
  validate(updateCompanyStatusSchema),
  asyncHandler(companyController.setStatus)
);

companyRouter.delete(
  '/:id',
  validate(companyIdParamSchema, 'params'),
  asyncHandler(companyController.remove)
);

companyRouter.use(errorHandler);

export default companyRouter;

// ASC 3D Takeoff — Building router.
//
// Self-contained: applies authentication + tenant resolution for the whole module, then
// validation + role checks per route, and finally its OWN error handler so it can be
// mounted anywhere without depending on app-level middleware ordering.
//
//     import { buildingRouter } from './src/routes/building.routes.js';
//     app.use('/buildings', buildingRouter);   // (express.json must be applied upstream)
//
//   GET    /buildings        list (any authenticated tenant user)
//   GET    /buildings/:id    read one
//   POST   /buildings        create   (COMPANY_ADMIN | INSPECTOR)
//   PUT    /buildings/:id    update   (COMPANY_ADMIN | INSPECTOR)
//   DELETE /buildings/:id    delete   (COMPANY_ADMIN)
//
// Authorization model: every authenticated tenant user may READ; mutations require an
// elevated role; SUPER_ADMIN passes every role gate (see requireRole).

import { Router } from 'express';
import { buildingController } from '../buildings/building.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createBuildingSchema,
  updateBuildingSchema,
  buildingIdParamSchema,
  listBuildingsQuerySchema,
} from '../validators/building.dto.js';

export const buildingRouter = Router();

// All building routes require an authenticated principal bound to a tenant.
buildingRouter.use(authenticate, resolveTenant);
// Mutations (POST/PUT/DELETE) require a scoped company — a global super admin gets a
// clean 400 instead of a NOT NULL companyId crash (HTTP 500).
buildingRouter.use(guardTenantMutations);

buildingRouter.get(
  '/',
  validate(listBuildingsQuerySchema, 'query'),
  asyncHandler(buildingController.list)
);

buildingRouter.get(
  '/:id',
  validate(buildingIdParamSchema, 'params'),
  asyncHandler(buildingController.getOne)
);

buildingRouter.post(
  '/',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(createBuildingSchema),
  asyncHandler(buildingController.create)
);

buildingRouter.put(
  '/:id',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(buildingIdParamSchema, 'params'),
  validate(updateBuildingSchema),
  asyncHandler(buildingController.update)
);

buildingRouter.delete(
  '/:id',
  requireRole('COMPANY_ADMIN'),
  validate(buildingIdParamSchema, 'params'),
  asyncHandler(buildingController.remove)
);

// Module-local error handler: AppErrors → JSON envelope, unexpected → masked 500.
buildingRouter.use(errorHandler);

export default buildingRouter;

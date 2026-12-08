// ASC 3D Takeoff — Project router.
//
// Self-contained: applies authentication + tenant resolution for the whole module, then
// validation + role checks per route, and finally its OWN error handler so it can be
// mounted anywhere without depending on app-level middleware ordering.
//
//     import { projectRouter } from './src/routes/project.routes.js';
//     app.use('/projects', projectRouter);   // (express.json must be applied upstream)
//
//   GET    /projects        list (any authenticated tenant user)
//   GET    /projects/:id    read one
//   POST   /projects        create   (COMPANY_ADMIN | INSPECTOR)
//   PUT    /projects/:id    update   (COMPANY_ADMIN | INSPECTOR)
//   DELETE /projects/:id    delete   (COMPANY_ADMIN)
//
// Authorization model: every authenticated tenant user may READ; mutations require an
// elevated role; SUPER_ADMIN passes every role gate (see requireRole).

import { Router } from 'express';
import { projectController } from '../projects/project.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createProjectSchema,
  updateProjectSchema,
  projectIdParamSchema,
  listProjectsQuerySchema,
} from '../validators/project.dto.js';

export const projectRouter = Router();

// All project routes require an authenticated principal bound to a tenant.
projectRouter.use(authenticate, resolveTenant);
// Mutations (POST/PUT/DELETE) require a scoped company — a global super admin gets a
// clean 400 instead of a NOT NULL companyId crash (HTTP 500).
projectRouter.use(guardTenantMutations);

projectRouter.get(
  '/',
  validate(listProjectsQuerySchema, 'query'),
  asyncHandler(projectController.list)
);

projectRouter.get(
  '/:id',
  validate(projectIdParamSchema, 'params'),
  asyncHandler(projectController.getOne)
);

// Recent Activity timeline (any authenticated tenant user). Placed before mutations; its
// path (/:id/activity) never collides with the bare /:id above.
projectRouter.get(
  '/:id/activity',
  validate(projectIdParamSchema, 'params'),
  asyncHandler(projectController.activity)
);

// Resolve which company owns a project (P1 cross-company open). A super admin may open a
// project in any company; the client calls this to adopt the owning company then load it.
projectRouter.get(
  '/:id/tenant',
  validate(projectIdParamSchema, 'params'),
  asyncHandler(projectController.resolveTenant)
);

projectRouter.post(
  '/',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(createProjectSchema),
  asyncHandler(projectController.create)
);

projectRouter.put(
  '/:id',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(projectIdParamSchema, 'params'),
  validate(updateProjectSchema),
  asyncHandler(projectController.update)
);

projectRouter.delete(
  '/:id',
  requireRole('COMPANY_ADMIN'),
  validate(projectIdParamSchema, 'params'),
  asyncHandler(projectController.remove)
);

projectRouter.post(
  '/:id/restore',
  requireRole('COMPANY_ADMIN'),
  validate(projectIdParamSchema, 'params'),
  asyncHandler(projectController.restore)
);

// Module-local error handler: AppErrors → JSON envelope, unexpected → masked 500.
projectRouter.use(errorHandler);

export default projectRouter;

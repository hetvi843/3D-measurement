// ASC 3D Takeoff — Takeoff persistence router.
//
// Self-contained (authenticate + resolveTenant + per-route validation/role + own error
// handler), mounted at /api/projects so it composes with the Project module without
// collision (its paths are all /:id/<sub>, never the bare /:id the Project router owns).
//
//   GET    /projects/:id/takeoff                      full document (any tenant user)
//   POST   /projects/:id/drawings                     create a drawing  (ADMIN | INSPECTOR)
//   POST   /projects/:id/drawings/:drawingId/pages    append a page     (ADMIN | INSPECTOR)
//   POST   /projects/:id/drawings/:drawingId/vectors  re-extract vectors(ADMIN | INSPECTOR)
//   PUT    /projects/:id/drawings/:drawingId          rename a drawing  (ADMIN | INSPECTOR)
//   DELETE /projects/:id/drawings/:drawingId          delete a drawing  (ADMIN | INSPECTOR)
//   PUT    /projects/:id/rooms                        replace rooms     (ADMIN | INSPECTOR)
//   PUT    /projects/:id/materials                    replace materials (ADMIN | INSPECTOR)
//   PUT    /projects/:id/scene                        upsert scene      (ADMIN | INSPECTOR)
//
// Read is open to any authenticated tenant user; writes require an elevated role (matches
// the Project module). SUPER_ADMIN passes every gate.

import { Router } from 'express';
import { takeoffController } from '../takeoff/takeoff.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  projectIdParamSchema,
  takeoffQuerySchema,
  drawingParamSchema,
  createDrawingSchema,
  updateDrawingSchema,
  addPageSchema,
  reextractVectorsSchema,
  putPagesSchema,
  putRoomsSchema,
  putMaterialsSchema,
  putSceneSchema,
} from '../validators/takeoff.dto.js';

export const takeoffRouter = Router();

takeoffRouter.use(authenticate, resolveTenant);
takeoffRouter.use(guardTenantMutations);

const writeRoles = ['COMPANY_ADMIN', 'INSPECTOR'];

takeoffRouter.get(
  '/:id/takeoff',
  validate(projectIdParamSchema, 'params'),
  validate(takeoffQuerySchema, 'query'),
  asyncHandler(takeoffController.getDocument)
);

takeoffRouter.post(
  '/:id/drawings',
  requireRole(...writeRoles),
  validate(projectIdParamSchema, 'params'),
  validate(createDrawingSchema),
  asyncHandler(takeoffController.createDrawing)
);

takeoffRouter.post(
  '/:id/drawings/:drawingId/pages',
  requireRole(...writeRoles),
  validate(drawingParamSchema, 'params'),
  validate(addPageSchema),
  asyncHandler(takeoffController.addPage)
);

takeoffRouter.post(
  '/:id/drawings/:drawingId/vectors',
  requireRole(...writeRoles),
  validate(drawingParamSchema, 'params'),
  validate(reextractVectorsSchema),
  asyncHandler(takeoffController.reextractVectors)
);

takeoffRouter.put(
  '/:id/drawings/:drawingId',
  requireRole(...writeRoles),
  validate(drawingParamSchema, 'params'),
  validate(updateDrawingSchema),
  asyncHandler(takeoffController.updateDrawing)
);

takeoffRouter.delete(
  '/:id/drawings/:drawingId',
  requireRole(...writeRoles),
  validate(drawingParamSchema, 'params'),
  asyncHandler(takeoffController.deleteDrawing)
);

takeoffRouter.post(
  '/:id/drawings/:drawingId/restore',
  requireRole(...writeRoles),
  validate(drawingParamSchema, 'params'),
  asyncHandler(takeoffController.restoreDrawing)
);

takeoffRouter.put(
  '/:id/rooms',
  requireRole(...writeRoles),
  validate(projectIdParamSchema, 'params'),
  validate(putRoomsSchema),
  asyncHandler(takeoffController.saveRooms)
);

takeoffRouter.put(
  '/:id/pages',
  requireRole(...writeRoles),
  validate(projectIdParamSchema, 'params'),
  validate(putPagesSchema),
  asyncHandler(takeoffController.savePages)
);

takeoffRouter.put(
  '/:id/materials',
  requireRole(...writeRoles),
  validate(projectIdParamSchema, 'params'),
  validate(putMaterialsSchema),
  asyncHandler(takeoffController.saveMaterials)
);

takeoffRouter.put(
  '/:id/scene',
  requireRole(...writeRoles),
  validate(projectIdParamSchema, 'params'),
  validate(putSceneSchema),
  asyncHandler(takeoffController.saveScene)
);

takeoffRouter.use(errorHandler);

export default takeoffRouter;

// ASC 3D Takeoff — Asset router.
//
// Self-contained: applies authentication + tenant resolution for the whole module, then
// validation + role checks per route, and finally its OWN error handler so it can be
// mounted anywhere without depending on app-level middleware ordering.
//
//     import { assetRouter } from './src/routes/asset.routes.js';
//     app.use('/assets', assetRouter);   // (express.json must be applied upstream)
//
//   GET    /assets               list (any authenticated tenant user)
//   GET    /assets/categories    Asset Category lookup (any tenant user)
//   GET    /assets/:id           read one
//   POST   /assets               create   (COMPANY_ADMIN | INSPECTOR)
//   PUT    /assets/:id           update   (COMPANY_ADMIN | INSPECTOR)
//   DELETE /assets/:id           delete   (COMPANY_ADMIN)
//   GET    /assets/:id/events    lifecycle history (any tenant user)
//   POST   /assets/:id/events    record lifecycle event (COMPANY_ADMIN | INSPECTOR)
//
// Authorization model: every authenticated tenant user may READ; mutations require an
// elevated role; SUPER_ADMIN passes every role gate (see requireRole). Every operation is
// company-scoped, building-scoped and tenant-isolated via the repository layer.

import { Router } from 'express';
import { assetController } from '../assets/asset.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createAssetSchema,
  updateAssetSchema,
  assetIdParamSchema,
  listAssetsQuerySchema,
  createAssetEventSchema,
  listAssetEventsQuerySchema,
} from '../validators/asset.dto.js';

export const assetRouter = Router();

// All asset routes require an authenticated principal bound to a tenant.
assetRouter.use(authenticate, resolveTenant);
// Mutations require a scoped company (global super admin → clean 400, not a 500).
assetRouter.use(guardTenantMutations);

assetRouter.get(
  '/',
  validate(listAssetsQuerySchema, 'query'),
  asyncHandler(assetController.list)
);

// Read-only Asset Category lookup. Declared BEFORE '/:id' so the literal path is not
// captured by the UUID param matcher. Any authenticated tenant user may read it.
assetRouter.get('/categories', asyncHandler(assetController.listCategories));

assetRouter.get(
  '/:id',
  validate(assetIdParamSchema, 'params'),
  asyncHandler(assetController.getOne)
);

assetRouter.post(
  '/',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(createAssetSchema),
  asyncHandler(assetController.create)
);

assetRouter.put(
  '/:id',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(assetIdParamSchema, 'params'),
  validate(updateAssetSchema),
  asyncHandler(assetController.update)
);

assetRouter.delete(
  '/:id',
  requireRole('COMPANY_ADMIN'),
  validate(assetIdParamSchema, 'params'),
  asyncHandler(assetController.remove)
);

// --- Asset Lifecycle Events ------------------------------------------------
assetRouter.get(
  '/:id/events',
  validate(assetIdParamSchema, 'params'),
  validate(listAssetEventsQuerySchema, 'query'),
  asyncHandler(assetController.listEvents)
);

assetRouter.post(
  '/:id/events',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(assetIdParamSchema, 'params'),
  validate(createAssetEventSchema),
  asyncHandler(assetController.recordEvent)
);

// Module-local error handler: AppErrors → JSON envelope, unexpected → masked 500.
assetRouter.use(errorHandler);

export default assetRouter;

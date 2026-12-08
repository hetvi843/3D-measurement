// ASC 3D Takeoff — Asset lookups router (Sprint 2, Task 12).
//
// Configurable, tenant-scoped CRUD for the four asset lookups that back the asset form:
//   GET    /asset-lookups/:kind        list (any authenticated tenant user)
//   POST   /asset-lookups/:kind        create   (COMPANY_ADMIN | INSPECTOR)
//   PUT    /asset-lookups/:kind/:id    update   (COMPANY_ADMIN | INSPECTOR)
//   DELETE /asset-lookups/:kind/:id    delete   (COMPANY_ADMIN)
//
// An INSPECTOR configures the vocabulary it works in — the building element types it classifies
// measurements with, the asset lookups it files assets under — so it creates and edits here.
// DELETE stays COMPANY_ADMIN: it removes a term the whole company's records are filed under, and
// that is the same line every other module in this codebase draws.
//
// `:kind` ∈ { categories, types, conditions, manufacturers }. Self-contained (auth + tenant
// resolution + its own error handler) so it can be mounted independently. Reads expose the
// tenant's own rows plus global lookups; mutations only affect the tenant's own rows.

import { Router } from 'express';
import { z } from 'zod';
import { assetLookupController } from '../assetLookups/assetLookup.controller.js';
import { LOOKUP_KIND_NAMES } from '../assetLookups/lookup.config.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { NotFoundError } from '../lib/AppError.js';

export const assetLookupRouter = Router({ mergeParams: true });

assetLookupRouter.use(authenticate, resolveTenant);
assetLookupRouter.use(guardTenantMutations);

// Reject an unknown :kind up front with a clean 404 (never reaches the service/DB).
assetLookupRouter.use('/:kind', (req, _res, next) => {
  if (!LOOKUP_KIND_NAMES.includes(req.params.kind)) {
    return next(new NotFoundError('Unknown lookup type', 'UNKNOWN_LOOKUP'));
  }
  return next();
});

const idParamSchema = z.object({
  kind: z.string(),
  id: z.string().uuid('Lookup id must be a valid UUID'),
});

assetLookupRouter.get('/:kind', asyncHandler(assetLookupController.list));

assetLookupRouter.post(
  '/:kind',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  asyncHandler(assetLookupController.create)
);

assetLookupRouter.put(
  '/:kind/:id',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(idParamSchema, 'params'),
  asyncHandler(assetLookupController.update)
);

assetLookupRouter.delete(
  '/:kind/:id',
  requireRole('COMPANY_ADMIN'),
  validate(idParamSchema, 'params'),
  asyncHandler(assetLookupController.remove)
);

assetLookupRouter.use(errorHandler);

export default assetLookupRouter;

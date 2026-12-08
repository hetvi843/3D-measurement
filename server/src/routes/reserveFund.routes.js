// ASC 3D Takeoff — Reserve Fund router.
//
// Self-contained: applies authentication + tenant resolution for the whole module, then
// validation + role checks per route, and finally its OWN error handler so it can be
// mounted anywhere without depending on app-level middleware ordering.
//
//     import { reserveFundRouter } from './src/routes/reserveFund.routes.js';
//     app.use('/reserve-funds', reserveFundRouter);   // (express.json must be applied upstream)
//
//   GET    /reserve-funds                      list (any tenant user)
//   GET    /reserve-funds/:id                  read one (+ items)
//   POST   /reserve-funds                      create   (COMPANY_ADMIN | INSPECTOR)
//   PUT    /reserve-funds/:id                  update   (COMPANY_ADMIN | INSPECTOR)
//   DELETE /reserve-funds/:id                  delete   (COMPANY_ADMIN)
//   GET    /reserve-funds/:id/forecast         funding projection (any tenant user)
//   POST   /reserve-funds/:id/generate         generate items from assets (COMPANY_ADMIN | INSPECTOR)
//   POST   /reserve-funds/:id/import           import a spreadsheet (xlsx/csv) (COMPANY_ADMIN | INSPECTOR)
//   POST   /reserve-funds/:id/analyze-import   re-analyse imported data     (COMPANY_ADMIN | INSPECTOR)
//   GET    /reserve-funds/:id/items            list items (any tenant user)
//   POST   /reserve-funds/:id/items            create item (COMPANY_ADMIN | INSPECTOR)
//   PUT    /reserve-funds/:id/items/:itemId    update item (COMPANY_ADMIN | INSPECTOR)
//   DELETE /reserve-funds/:id/items/:itemId    delete item (COMPANY_ADMIN | INSPECTOR)
//
// Authorization model: every authenticated tenant user may READ; mutations require an
// elevated role; SUPER_ADMIN passes every role gate. Every operation is company-scoped,
// building-scoped and tenant-isolated via the repository layer.

import { Router } from 'express';
import { reserveFundController } from '../reserveFunds/reserveFund.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createPlanSchema,
  updatePlanSchema,
  planIdParamSchema,
  listPlansQuerySchema,
  createItemSchema,
  updateItemSchema,
  itemIdParamSchema,
  listItemsQuerySchema,
  generatePlanSchema,
  forecastQuerySchema,
  importSpreadsheetSchema,
} from '../validators/reserveFund.dto.js';

export const reserveFundRouter = Router();

// All reserve fund routes require an authenticated principal bound to a tenant.
reserveFundRouter.use(authenticate, resolveTenant);
// Mutations require a scoped company (global super admin → clean 400, not a 500).
reserveFundRouter.use(guardTenantMutations);

// --- Plan CRUD -------------------------------------------------------------
reserveFundRouter.get(
  '/',
  validate(listPlansQuerySchema, 'query'),
  asyncHandler(reserveFundController.list)
);

reserveFundRouter.post(
  '/',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(createPlanSchema),
  asyncHandler(reserveFundController.create)
);

reserveFundRouter.get(
  '/:id',
  validate(planIdParamSchema, 'params'),
  asyncHandler(reserveFundController.getOne)
);

reserveFundRouter.put(
  '/:id',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(planIdParamSchema, 'params'),
  validate(updatePlanSchema),
  asyncHandler(reserveFundController.update)
);

reserveFundRouter.delete(
  '/:id',
  requireRole('COMPANY_ADMIN'),
  validate(planIdParamSchema, 'params'),
  asyncHandler(reserveFundController.remove)
);

reserveFundRouter.post(
  '/:id/restore',
  requireRole('COMPANY_ADMIN'),
  validate(planIdParamSchema, 'params'),
  asyncHandler(reserveFundController.restore)
);

// --- Generation + forecast -------------------------------------------------
reserveFundRouter.get(
  '/:id/forecast',
  validate(planIdParamSchema, 'params'),
  validate(forecastQuerySchema, 'query'),
  asyncHandler(reserveFundController.forecast)
);

reserveFundRouter.post(
  '/:id/generate',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(planIdParamSchema, 'params'),
  validate(generatePlanSchema),
  asyncHandler(reserveFundController.generate)
);

// --- Spreadsheet import + AI analysis --------------------------------------
reserveFundRouter.post(
  '/:id/import',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(planIdParamSchema, 'params'),
  validate(importSpreadsheetSchema),
  asyncHandler(reserveFundController.importSpreadsheet)
);

reserveFundRouter.post(
  '/:id/analyze-import',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(planIdParamSchema, 'params'),
  asyncHandler(reserveFundController.analyzeImport)
);

// --- Reserve Fund Items ----------------------------------------------------
reserveFundRouter.get(
  '/:id/items',
  validate(planIdParamSchema, 'params'),
  validate(listItemsQuerySchema, 'query'),
  asyncHandler(reserveFundController.listItems)
);

reserveFundRouter.post(
  '/:id/items',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(planIdParamSchema, 'params'),
  validate(createItemSchema),
  asyncHandler(reserveFundController.createItem)
);

reserveFundRouter.put(
  '/:id/items/:itemId',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(itemIdParamSchema, 'params'),
  validate(updateItemSchema),
  asyncHandler(reserveFundController.updateItem)
);

reserveFundRouter.delete(
  '/:id/items/:itemId',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(itemIdParamSchema, 'params'),
  asyncHandler(reserveFundController.removeItem)
);

// Module-local error handler: AppErrors → JSON envelope, unexpected → masked 500.
reserveFundRouter.use(errorHandler);

export default reserveFundRouter;

// ASC 3D Takeoff — Assessment router.
//
// Self-contained: applies authentication + tenant resolution for the whole module, then
// validation + role checks per route, and finally its OWN error handler so it can be
// mounted anywhere without depending on app-level middleware ordering.
//
//     import { assessmentRouter } from './src/routes/assessment.routes.js';
//     app.use('/assessments', assessmentRouter);   // (express.json must be applied upstream)
//
//   GET    /assessments                         list / history (any tenant user)
//   GET    /assessments/comparison              long-term comparison (any tenant user)
//   GET    /assessments/:id                     read one
//   POST   /assessments                         create   (COMPANY_ADMIN | INSPECTOR)
//   PUT    /assessments/:id                     update   (COMPANY_ADMIN | INSPECTOR)
//   DELETE /assessments/:id                     delete   (COMPANY_ADMIN)
//   GET    /assessments/:id/reports             list reports (any tenant user)
//   POST   /assessments/:id/reports             create report (COMPANY_ADMIN | INSPECTOR)
//   PUT    /assessments/:id/reports/:reportId   update report — Draft→Final→Archived
//   GET    /assessments/:id/measurements        list measurements (any tenant user)
//   GET    /assessments/:id/measurements/summary  area/volume roll-up (any tenant user)
//   POST   /assessments/:id/measurements        record measurement (COMPANY_ADMIN | INSPECTOR)
//
// Authorization model: every authenticated tenant user may READ; mutations require an
// elevated role; SUPER_ADMIN passes every role gate. Every operation is company-scoped,
// building-scoped and tenant-isolated via the repository layer.
//
// Route ORDER matters: the literal `/comparison` path is registered before `/:id` so it is
// not captured as an id param.

import { Router } from 'express';
import { assessmentController } from '../assessments/assessment.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createAssessmentSchema,
  updateAssessmentSchema,
  assessmentIdParamSchema,
  listAssessmentsQuerySchema,
  comparisonQuerySchema,
  createReportSchema,
  updateReportSchema,
  reportIdParamSchema,
  listReportsQuerySchema,
  createMeasurementSchema,
  listMeasurementsQuerySchema,
} from '../validators/assessment.dto.js';

export const assessmentRouter = Router();

// All assessment routes require an authenticated principal bound to a tenant.
assessmentRouter.use(authenticate, resolveTenant);
// Mutations require a scoped company (global super admin → clean 400, not a 500).
assessmentRouter.use(guardTenantMutations);

// --- Collection + comparison (literal path before /:id) --------------------
assessmentRouter.get(
  '/',
  validate(listAssessmentsQuerySchema, 'query'),
  asyncHandler(assessmentController.list)
);

assessmentRouter.get(
  '/comparison',
  validate(comparisonQuerySchema, 'query'),
  asyncHandler(assessmentController.comparison)
);

// --- Single assessment CRUD ------------------------------------------------
assessmentRouter.get(
  '/:id',
  validate(assessmentIdParamSchema, 'params'),
  asyncHandler(assessmentController.getOne)
);

assessmentRouter.post(
  '/',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(createAssessmentSchema),
  asyncHandler(assessmentController.create)
);

assessmentRouter.put(
  '/:id',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(assessmentIdParamSchema, 'params'),
  validate(updateAssessmentSchema),
  asyncHandler(assessmentController.update)
);

assessmentRouter.delete(
  '/:id',
  requireRole('COMPANY_ADMIN'),
  validate(assessmentIdParamSchema, 'params'),
  asyncHandler(assessmentController.remove)
);

// --- Assessment Reports (Draft / Final / Archived) -------------------------
assessmentRouter.get(
  '/:id/reports',
  validate(assessmentIdParamSchema, 'params'),
  validate(listReportsQuerySchema, 'query'),
  asyncHandler(assessmentController.listReports)
);

assessmentRouter.post(
  '/:id/reports',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(assessmentIdParamSchema, 'params'),
  validate(createReportSchema),
  asyncHandler(assessmentController.createReport)
);

assessmentRouter.put(
  '/:id/reports/:reportId',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(reportIdParamSchema, 'params'),
  validate(updateReportSchema),
  asyncHandler(assessmentController.updateReport)
);

// --- Measurements (interior / exterior / dimensions / area / volume) -------
assessmentRouter.get(
  '/:id/measurements/summary',
  validate(assessmentIdParamSchema, 'params'),
  asyncHandler(assessmentController.measurementSummary)
);

assessmentRouter.get(
  '/:id/measurements',
  validate(assessmentIdParamSchema, 'params'),
  validate(listMeasurementsQuerySchema, 'query'),
  asyncHandler(assessmentController.listMeasurements)
);

assessmentRouter.post(
  '/:id/measurements',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(assessmentIdParamSchema, 'params'),
  validate(createMeasurementSchema),
  asyncHandler(assessmentController.createMeasurement)
);

// Module-local error handler: AppErrors → JSON envelope, unexpected → masked 500.
assessmentRouter.use(errorHandler);

export default assessmentRouter;

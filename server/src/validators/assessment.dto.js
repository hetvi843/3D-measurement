// ASC 3D Takeoff — Assessment request DTOs + validation schemas (Zod).
//
// A Building has many assessments across years (Assessment 2026, 2029, 2032, …). The
// create/update body maps onto the Prisma `Assessment` model, composed from logical groups:
//
//   1. Identity & schedule — buildingId, assessmentYear, title, assessmentDate, status, type
//   2. People              — inspectorId (the assigned inspector)
//   3. Findings & condition — summary, findings, recommendations, overallCondition
//
// FIELD MAPPING NOTES (API ⇄ column):
//   • `assessmentDate`  → `scheduledDate`  ("Assessment Date")
//   • `inspectorId`     → `assignedToId`   ("Inspector")
//   • `assessmentYear`  is the year the assessment belongs to (history key). When omitted it
//     is derived from `assessmentDate` in the service.
//   • `title` defaults to `Assessment {year}` in the service when omitted.
//
// This module relies on four columns added to the Assessment model (assessmentType,
// findings, recommendations, overallCondition) — see docs/ASSESSMENT_MANAGEMENT.md for the
// pending additive migration.
//
// Sub-resources (Assessment Reports, Measurements) have their own schemas at the bottom.

import { z } from 'zod';

const CURRENT_YEAR = new Date().getFullYear();

// Mirror the Prisma `AssessmentStatus` enum.
export const ASSESSMENT_STATUSES = ['DRAFT', 'IN_PROGRESS', 'COMPLETED', 'ARCHIVED'];

// Assessment Type is stored as a String (app-layer validated) so new types never need a
// DB migration. These are the canonical building-assessment types.
export const ASSESSMENT_TYPES = [
  'CONDITION_ASSESSMENT',
  'RESERVE_FUND_STUDY',
  'ASSET_ASSESSMENT',
  'FULL_ASSESSMENT',
  'ANNUAL_REVIEW',
  'OTHER',
];

// --- Assessment Reports -----------------------------------------------------
// Mirror the Prisma `ReportType` enum.
export const REPORT_TYPES = ['CONDITION', 'RESERVE_FUND', 'ASSET', 'FULL_ASSESSMENT'];

// The API exposes a 3-state report lifecycle (Draft → Final → Archived). The Prisma
// `ReportStatus` enum uses FINALIZED for "Final"; these maps are the single source of truth.
export const REPORT_STATUSES = ['DRAFT', 'FINAL', 'ARCHIVED'];
export const REPORT_STATUS_TO_DB = Object.freeze({
  DRAFT: 'DRAFT',
  FINAL: 'FINALIZED',
  ARCHIVED: 'ARCHIVED',
});
export const REPORT_STATUS_FROM_DB = Object.freeze({
  DRAFT: 'DRAFT',
  GENERATED: 'DRAFT', // intermediate machine state surfaces as DRAFT to clients
  FINALIZED: 'FINAL',
  ARCHIVED: 'ARCHIVED',
});

// --- Measurements -----------------------------------------------------------
// Mirror the Prisma `MeasurementScope` enum (Interior vs Exterior measurements).
export const MEASUREMENT_SCOPES = ['INTERIOR', 'EXTERIOR'];

// Unit allow-lists used both to validate input and to classify a measurement as a building
// dimension, an area calculation, or a volume calculation in the summary roll-up.
export const LINEAR_UNITS = ['mm', 'cm', 'm', 'km', 'in', 'ft', 'yd'];
export const AREA_UNITS = ['sqmm', 'sqcm', 'sqm', 'm2', 'sqft', 'ft2', 'sqyd'];
export const VOLUME_UNITS = ['m3', 'cum', 'cbm', 'l', 'ft3', 'cuft', 'gal'];
export const MEASUREMENT_UNITS = [...LINEAR_UNITS, ...AREA_UNITS, ...VOLUME_UNITS, 'count'];

// Optional, trimmed string that becomes null when blank/omitted.
const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullish();

// Overall Building Condition: 1 (poor) .. 5 (excellent).
const overallCondition = z.coerce
  .number()
  .int()
  .min(1, 'overallCondition must be between 1 and 5')
  .max(5, 'overallCondition must be between 1 and 5')
  .nullish();

// --- Assessment body --------------------------------------------------------
const assessmentBody = z.object({
  // 1. Identity & schedule
  buildingId: z.string().uuid('buildingId must be a valid UUID'),
  assessmentYear: z.coerce
    .number()
    .int()
    .min(1900, 'assessmentYear seems too early')
    .max(CURRENT_YEAR + 50, 'assessmentYear is too far in the future')
    .optional(), // derived from assessmentDate when omitted (service)
  title: optionalText(255), // defaults to `Assessment {year}` when omitted (service)
  assessmentDate: z.coerce.date().nullish(), // → scheduledDate
  completedDate: z.coerce.date().nullish(),
  status: z.enum(ASSESSMENT_STATUSES).default('DRAFT'),
  assessmentType: z.enum(ASSESSMENT_TYPES).default('CONDITION_ASSESSMENT'),
  // 2. People
  inspectorId: z.string().uuid('inspectorId must be a valid UUID').nullish(), // → assignedToId
  // 3. Findings & condition
  summary: optionalText(5000),
  findings: optionalText(20000),
  recommendations: optionalText(20000),
  overallCondition,
});

// POST /assessments — buildingId required; year/title resolved in the service. Require at
// least a year or a date so an assessment can be placed on the building's timeline.
export const createAssessmentSchema = assessmentBody
  .strict()
  .refine((d) => d.assessmentYear != null || d.assessmentDate != null, {
    message: 'Provide assessmentYear or assessmentDate',
    path: ['assessmentYear'],
  });

// PUT /assessments/:id — partial; reject an empty payload so a no-op PUT is a 400.
export const updateAssessmentSchema = assessmentBody
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

// Route params: :id must be a UUID.
export const assessmentIdParamSchema = z.object({
  id: z.string().uuid('Assessment id must be a valid UUID'),
});

// GET /assessments — filtering + pagination. Isolation is by companyId (injected); these
// filters only narrow results WITHIN the already-isolated tenant.
export const listAssessmentsQuerySchema = z.object({
  buildingId: z.string().uuid().optional(),
  assessmentYear: z.coerce.number().int().optional(),
  // Inclusive year range for assessment-history queries.
  yearFrom: z.coerce.number().int().optional(),
  yearTo: z.coerce.number().int().optional(),
  status: z.enum(ASSESSMENT_STATUSES).optional(),
  assessmentType: z.enum(ASSESSMENT_TYPES).optional(),
  inspectorId: z.string().uuid().optional(),
  search: z.string().trim().max(255).optional(), // matches title / summary
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// GET /assessments/comparison — long-term comparison across a building's assessment years.
export const comparisonQuerySchema = z.object({
  buildingId: z.string().uuid('buildingId must be a valid UUID'),
  yearFrom: z.coerce.number().int().optional(),
  yearTo: z.coerce.number().int().optional(),
});

// --- Assessment Report schemas ----------------------------------------------
// POST /assessments/:id/reports
export const createReportSchema = z
  .object({
    reportType: z.enum(REPORT_TYPES).default('CONDITION'),
    title: z.string().trim().min(1, 'Report title is required').max(255),
    status: z.enum(REPORT_STATUSES).default('DRAFT'),
    storageKey: optionalText(512),
    // Structured report content (findings, recommendations, reserve-fund implications, …).
    payload: z.record(z.string(), z.unknown()).nullish(),
  })
  .strict();

// PUT /assessments/:id/reports/:reportId — partial; drives the Draft → Final → Archived flow.
export const updateReportSchema = z
  .object({
    reportType: z.enum(REPORT_TYPES).optional(),
    title: z.string().trim().min(1).max(255).optional(),
    status: z.enum(REPORT_STATUSES).optional(),
    storageKey: optionalText(512),
    payload: z.record(z.string(), z.unknown()).nullish(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const reportIdParamSchema = z.object({
  id: z.string().uuid('Assessment id must be a valid UUID'),
  reportId: z.string().uuid('Report id must be a valid UUID'),
});

export const listReportsQuerySchema = z.object({
  reportType: z.enum(REPORT_TYPES).optional(),
  status: z.enum(REPORT_STATUSES).optional(),
});

// --- Measurement schemas ----------------------------------------------------
// POST /assessments/:id/measurements — record an interior/exterior measurement, a building
// dimension, or an area/volume calculation. Classification (dimension/area/volume) is by
// `unit` in the summary roll-up.
export const createMeasurementSchema = z
  .object({
    scope: z.enum(MEASUREMENT_SCOPES),
    // e.g. "wall_area", "roof_area", "floor_area", "perimeter", "height", "building_volume".
    type: z.string().trim().min(1, 'Measurement type is required').max(120),
    value: z.coerce.number().finite('value must be a number'),
    unit: z.enum(MEASUREMENT_UNITS),
    floorId: z.string().uuid('floorId must be a valid UUID').nullish(),
    geometry: z.record(z.string(), z.unknown()).nullish(),
    notes: optionalText(2000),
  })
  .strict();

export const listMeasurementsQuerySchema = z.object({
  scope: z.enum(MEASUREMENT_SCOPES).optional(),
  type: z.string().trim().max(120).optional(),
  floorId: z.string().uuid().optional(),
});

export default {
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
  ASSESSMENT_STATUSES,
  ASSESSMENT_TYPES,
  REPORT_TYPES,
  REPORT_STATUSES,
  REPORT_STATUS_TO_DB,
  REPORT_STATUS_FROM_DB,
  MEASUREMENT_SCOPES,
  MEASUREMENT_UNITS,
  LINEAR_UNITS,
  AREA_UNITS,
  VOLUME_UNITS,
};

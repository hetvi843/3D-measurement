// ASC 3D Takeoff — Asset request DTOs + validation schemas (Zod).
//
// Assets are building components (boilers, roofs, elevators, HVAC, …). The create/update
// body is flat (maps to the Prisma `Asset` model) but is composed from five logical groups
// so the API contract reads as the spec describes:
//
//   1. Classification     — what it is and where it lives (buildingId, categoryId, name,
//                           status, priority)
//   2. Identification     — manufacturer / model / serial / physical location
//   3. Lifecycle & Condition — installation date, expected lifespan, condition rating
//   4. Financial          — replacement cost
//   5. Notes & Metadata   — free-text notes + open-ended JSON
//
// FIELD MAPPING NOTES (the schema cannot be migrated in this phase, so the API maps onto
// existing columns):
//   • `notes`                 → persisted to the `description` column (the asset's only
//                               free-text field).
//   • `installDate`           → "Installation Date".
//   • `expectedLifeYears`     → "Expected Lifespan" (years).
//   • `remainingUsefulLifeYears` is DERIVED (expectedLifeYears − years elapsed since
//     installDate) and computed in AssetService — it is read-only, never accepted here.
//
// Strings are trimmed; empty optional strings are normalized to null. Numbers/dates are
// coerced (body/query values may arrive as strings).

import { z } from 'zod';

// Mirror the Prisma `AssetStatus` / `AssetPriority` enums.
export const ASSET_STATUSES = [
  'ACTIVE',
  'NEEDS_REPAIR',
  'NEEDS_REPLACEMENT',
  'REPLACED',
  'DECOMMISSIONED',
];
export const ASSET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

// Asset Lifecycle Events. The API exposes business-friendly verbs; the Prisma
// `LifecycleEventType` enum uses shorter tokens. These maps are the single source of truth
// for the translation, shared by the validators and AssetService.
export const LIFECYCLE_EVENT_TYPES = [
  'INSTALLED',
  'INSPECTED',
  'REPAIRED',
  'REPLACED',
  'RETIRED',
];
export const LIFECYCLE_EVENT_TYPE_TO_DB = Object.freeze({
  INSTALLED: 'INSTALL',
  INSPECTED: 'INSPECT',
  REPAIRED: 'REPAIR',
  REPLACED: 'REPLACE',
  RETIRED: 'DECOMMISSION',
});
export const LIFECYCLE_EVENT_TYPE_FROM_DB = Object.freeze(
  Object.fromEntries(
    Object.entries(LIFECYCLE_EVENT_TYPE_TO_DB).map(([api, db]) => [db, api])
  )
);

const CURRENT_YEAR = new Date().getFullYear();

// Decimal(14,2) upper bound used for monetary columns (replacementCost, event cost).
const MAX_MONEY = 999_999_999.99;

// Optional, trimmed string that becomes null when blank/omitted.
const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullish();

const optionalMoney = (label) =>
  z.coerce
    .number()
    .nonnegative(`${label} cannot be negative`)
    .max(MAX_MONEY, `${label} is too large`)
    .nullish();

// Condition is a 1 (worst) .. 5 (best) integer rating.
const conditionRating = z.coerce
  .number()
  .int()
  .min(1, 'conditionRating must be between 1 and 5')
  .max(5, 'conditionRating must be between 1 and 5')
  .nullish();

// --- 1. Classification ------------------------------------------------------
// Sprint 2 (Task 12): assets belong to a PROJECT (optional), not a building. Manufacturer is
// REQUIRED; Category / Type / Condition are optional configurable lookups. buildingId is kept
// as an optional legacy link (a building no longer owns an asset).
const classification = z.object({
  projectId: z.string().uuid('projectId must be a valid UUID').nullish(),
  buildingId: z.string().uuid('buildingId must be a valid UUID').nullish(),
  categoryId: z.string().uuid('categoryId must be a valid UUID').nullish(),
  assetTypeId: z.string().uuid('assetTypeId must be a valid UUID').nullish(),
  assetConditionId: z.string().uuid('assetConditionId must be a valid UUID').nullish(),
  // Shared building ontology (Task 3) — the canonical physical classification, same source of
  // truth as measurements. Plus Blueprint → Measurement → Asset provenance.
  buildingElementTypeId: z.string().uuid('buildingElementTypeId must be a valid UUID').nullish(),
  buildingElementSubtypeId: z.string().uuid('buildingElementSubtypeId must be a valid UUID').nullish(),
  drawingId: z.string().uuid('drawingId must be a valid UUID').nullish(),
  sourceMeasurementClientId: optionalText(128),
  name: z.string().trim().min(1, 'Asset name is required').max(255),
  status: z.enum(ASSET_STATUSES).default('ACTIVE'),
  priority: z.enum(ASSET_PRIORITIES).default('MEDIUM'),
});

// --- 2. Identification ------------------------------------------------------
const identification = z.object({
  // Manufacturer is a configurable lookup reference. Optional at the API layer so an asset can
  // be created directly from a measurement (Blueprint → Measurement → Asset) without one; the
  // manual Asset form still encourages it. The DB column is nullable.
  manufacturerId: z.string().uuid('Select a manufacturer').nullish(),
  modelNumber: optionalText(255), // "Model"
  serialNumber: optionalText(255),
  location: optionalText(255), // e.g. "Roof — north wing", "Boiler room B2"
});

// --- 3. Lifecycle & Condition -----------------------------------------------
const lifecycleAndCondition = z.object({
  installDate: z.coerce.date().nullish(), // "Installation Date"
  expectedLifeYears: z.coerce
    .number()
    .int()
    .min(1, 'expectedLifeYears must be at least 1')
    .max(150, 'expectedLifeYears seems too large')
    .nullish(), // "Expected Lifespan"
  warrantyExpiry: z.coerce.date().nullish(), // "Warranty Expiry"
  conditionRating, // latest known condition (also maintained by INSPECTED events)
});

// --- 4. Financial -----------------------------------------------------------
const financial = z.object({
  replacementCost: optionalMoney('replacementCost'), // → Decimal(14,2)
});

// --- 5. Notes & Metadata ----------------------------------------------------
const notesAndMetadata = z.object({
  notes: optionalText(5000), // persisted to the `description` column
  metadata: z.record(z.string(), z.unknown()).nullish(),
});

// Composed flat shape used by both create and update.
const assetBody = classification
  .merge(identification)
  .merge(lifecycleAndCondition)
  .merge(financial)
  .merge(notesAndMetadata);

// POST /assets — buildingId, categoryId and name required; the rest optional.
export const createAssetSchema = assetBody.strict();

// PUT /assets/:id — partial update; reject an empty payload so a no-op PUT is a 400.
export const updateAssetSchema = assetBody
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

// Route params: :id must be a UUID.
export const assetIdParamSchema = z.object({
  id: z.string().uuid('Asset id must be a valid UUID'),
});

// GET /assets — filtering + pagination. Isolation is by companyId (injected); these
// filters only narrow results WITHIN the already-isolated tenant.
export const listAssetsQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  buildingId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  manufacturerId: z.string().uuid().optional(),
  assetTypeId: z.string().uuid().optional(),
  status: z.enum(ASSET_STATUSES).optional(),
  priority: z.enum(ASSET_PRIORITIES).optional(),
  search: z.string().trim().max(255).optional(), // name / model / serial
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// POST /assets/:id/events — record an Asset Lifecycle Event. `performedById` is taken from
// the authenticated principal (never the body) so the audit trail cannot be spoofed.
export const createAssetEventSchema = z
  .object({
    type: z.enum(LIFECYCLE_EVENT_TYPES),
    eventDate: z.coerce.date().default(() => new Date()),
    cost: optionalMoney('cost'),
    conditionRating,
    // Optional link to the assessment during which the event was recorded.
    assessmentId: z.string().uuid('assessmentId must be a valid UUID').nullish(),
    notes: optionalText(5000),
  })
  .strict();

// GET /assets/:id/events — optional filter by event type.
export const listAssetEventsQuerySchema = z.object({
  type: z.enum(LIFECYCLE_EVENT_TYPES).optional(),
});

export default {
  createAssetSchema,
  updateAssetSchema,
  assetIdParamSchema,
  listAssetsQuerySchema,
  createAssetEventSchema,
  listAssetEventsQuerySchema,
  ASSET_STATUSES,
  ASSET_PRIORITIES,
  LIFECYCLE_EVENT_TYPES,
  LIFECYCLE_EVENT_TYPE_TO_DB,
  LIFECYCLE_EVENT_TYPE_FROM_DB,
};

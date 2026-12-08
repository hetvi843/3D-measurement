// ASC 3D Takeoff — Building request DTOs + validation schemas (Zod).
//
// The create/update body is flat (maps 1:1 to the Prisma `Building` model) but is composed
// from four logical groups so the API contract reads as the spec describes:
//
//   1. Building Information   — identity & lifecycle (name, code, projectId, status)
//   2. Address Information    — postal address
//   3. Construction Information — physical/build facts
//   4. Building Metadata      — open-ended JSON for tenant-specific extras
//
// Strings are trimmed; empty optional strings are normalized to null so the column stores
// NULL rather than "". Numbers are coerced (query/body values may arrive as strings).

import { z } from 'zod';

const CURRENT_YEAR = new Date().getFullYear();

export const BUILDING_STATUSES = ['ACTIVE', 'INACTIVE', 'DECOMMISSIONED'];

// Columns the list may be sorted by. Whitelisted so an arbitrary client value can never
// reach Prisma's orderBy (injection-safe). Mirrors the sortable columns in the UI.
export const BUILDING_SORT_FIELDS = [
  'name',
  'code',
  'status',
  'yearBuilt',
  'storeys',
  'grossFloorAreaSqm',
  'createdAt',
  'updatedAt',
];

// Optional, trimmed string that becomes null when blank/omitted.
const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullish();

// --- 1. Building Information ------------------------------------------------
const buildingInformation = z.object({
  name: z.string().trim().min(1, 'Building name is required').max(255),
  // Tenant-unique short code (DB enforces @@unique([companyId, code])).
  code: optionalText(64),
  projectId: z.string().uuid('projectId must be a valid UUID').nullish(),
  status: z.enum(BUILDING_STATUSES).default('ACTIVE'),
});

// --- 2. Address Information -------------------------------------------------
const addressInformation = z.object({
  addressLine1: optionalText(255),
  addressLine2: optionalText(255),
  city: optionalText(120),
  region: optionalText(120), // province / state
  postalCode: optionalText(20),
  country: optionalText(2).transform((v) => (v ? v.toUpperCase() : v)), // ISO-3166 alpha-2
});

// --- 3. Construction Information --------------------------------------------
const constructionInformation = z.object({
  yearBuilt: z.coerce
    .number()
    .int()
    .min(1800, 'yearBuilt seems too early')
    .max(CURRENT_YEAR + 5, 'yearBuilt cannot be far in the future')
    .nullish(),
  storeys: z.coerce.number().int().min(1).max(300).nullish(),
  // Maps to Decimal(12,2). Accept number or numeric string; keep as number for Prisma.
  grossFloorAreaSqm: z.coerce
    .number()
    .positive('grossFloorAreaSqm must be positive')
    .max(100_000_000)
    .nullish(),
});

// --- 4. Building Metadata ---------------------------------------------------
const metadataInformation = z.object({
  // Free-form JSON object (e.g. { heritageListed: true, managerContact: "..." }).
  metadata: z.record(z.string(), z.unknown()).nullish(),
});

// Composed flat shape used by both create and update.
const buildingBody = buildingInformation
  .merge(addressInformation)
  .merge(constructionInformation)
  .merge(metadataInformation);

// POST /buildings — name required, everything else optional (status defaults to ACTIVE).
export const createBuildingSchema = buildingBody.strict();

// PUT /buildings/:id — partial update; reject an empty payload so a no-op PUT is a 400.
export const updateBuildingSchema = buildingBody
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

// Route params: :id must be a UUID.
export const buildingIdParamSchema = z.object({
  id: z.string().uuid('Building id must be a valid UUID'),
});

// GET /buildings — filtering + pagination.
export const listBuildingsQuerySchema = z.object({
  status: z.enum(BUILDING_STATUSES).optional(),
  projectId: z.string().uuid().optional(),
  search: z.string().trim().max(255).optional(), // matches name or code
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  sortBy: z.enum(BUILDING_SORT_FIELDS).default('name'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export default {
  createBuildingSchema,
  updateBuildingSchema,
  buildingIdParamSchema,
  listBuildingsQuerySchema,
  BUILDING_STATUSES,
  BUILDING_SORT_FIELDS,
};

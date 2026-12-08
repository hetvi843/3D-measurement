// ASC 3D Takeoff — Reserve Fund request DTOs + validation schemas (Zod).
//
// Reserve fund studies are the client's core business. A ReserveFundPlan is a long-horizon
// funding model for ONE building; ReserveFundItems are the per-year line entries (a
// replacement expense and/or a contribution). Plans can be generated from the building's
// assets (replacement forecasting) and projected year-by-year (the funding schedule).
//
//   1. Plan parameters — name, planStartYear, horizonYears, openingBalance, inflationRate,
//                        interestRate, plus the building / assessment it belongs to
//   2. Items           — year, optional asset link, expense, contribution
//
// Money maps to Decimal(16,2); rates map to Decimal(6,4) and are fractions (0.03 = 3%).
// Numbers/dates are coerced (body/query values may arrive as strings).

import { z } from 'zod';

const CURRENT_YEAR = new Date().getFullYear();

// Decimal(16,2) upper bound.
const MAX_MONEY = 99_999_999_999_999.99;

const money = (label, { allowNegative = false } = {}) => {
  let n = z.coerce.number().finite(`${label} must be a number`).max(MAX_MONEY, `${label} is too large`);
  if (!allowNegative) n = n.min(0, `${label} cannot be negative`);
  else n = n.min(-MAX_MONEY);
  return n;
};

// Rate as a fraction in [0, 1] → Decimal(6,4) (e.g. 0.0300 = 3%).
const rate = (label) =>
  z.coerce
    .number()
    .min(0, `${label} cannot be negative`)
    .max(1, `${label} must be a fraction (0–1, e.g. 0.03 for 3%)`);

const year = z.coerce
  .number()
  .int()
  .min(1900, 'year seems too early')
  .max(CURRENT_YEAR + 100, 'year is too far in the future');

const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullish();

// --- Plan body --------------------------------------------------------------
const planBody = z.object({
  buildingId: z.string().uuid('buildingId must be a valid UUID'),
  // Optional: the assessment that produced/refreshed this plan.
  assessmentId: z.string().uuid('assessmentId must be a valid UUID').nullish(),
  name: z.string().trim().min(1, 'Plan name is required').max(255),
  planStartYear: year.default(CURRENT_YEAR),
  horizonYears: z.coerce
    .number()
    .int()
    .min(1, 'horizonYears must be at least 1')
    .max(100, 'horizonYears cannot exceed 100')
    .default(30),
  openingBalance: money('openingBalance').default(0),
  inflationRate: rate('inflationRate').default(0),
  interestRate: rate('interestRate').default(0),
});

// POST /reserve-funds
export const createPlanSchema = planBody.strict();

// PUT /reserve-funds/:id — partial; reject an empty payload so a no-op PUT is a 400.
export const updatePlanSchema = planBody
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const planIdParamSchema = z.object({
  id: z.string().uuid('Reserve fund plan id must be a valid UUID'),
});

// GET /reserve-funds — filtering + pagination. Isolation is by companyId (injected); these
// filters only narrow results WITHIN the already-isolated tenant.
export const listPlansQuerySchema = z.object({
  buildingId: z.string().uuid().optional(),
  assessmentId: z.string().uuid().optional(),
  search: z.string().trim().max(255).optional(), // matches name
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  // Show the archive (soft-deleted plans) instead of the live list.
  archived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// --- Reserve Fund Item schemas ----------------------------------------------
const itemBody = z.object({
  year, // validated against the plan's forecast window in the service
  assetId: z.string().uuid('assetId must be a valid UUID').nullish(),
  description: optionalText(255),
  expense: money('expense').default(0),
  contribution: money('contribution').default(0),
});

export const createItemSchema = itemBody.strict();

export const updateItemSchema = itemBody
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const itemIdParamSchema = z.object({
  id: z.string().uuid('Reserve fund plan id must be a valid UUID'),
  itemId: z.string().uuid('Reserve fund item id must be a valid UUID'),
});

export const listItemsQuerySchema = z.object({
  assetId: z.string().uuid().optional(),
  year: z.coerce.number().int().optional(),
  yearFrom: z.coerce.number().int().optional(),
  yearTo: z.coerce.number().int().optional(),
});

// --- Generation + forecast schemas ------------------------------------------
// POST /reserve-funds/:id/generate — build replacement-forecast items from the building's
// assets. `replace` (default) clears existing asset-linked items first; `append` keeps them.
export const generatePlanSchema = z
  .object({
    mode: z.enum(['replace', 'append']).default('replace'),
    // Include assets already REPLACED / DECOMMISSIONED in the forecast (default: skip them).
    includeRetired: z.coerce.boolean().default(false),
  })
  .strict();

// GET /reserve-funds/:id/forecast — project the funding schedule. `as_entered` uses the
// contributions on the items; `level` uses the computed level (fully-funded) contribution.
export const forecastQuerySchema = z.object({
  funding: z.enum(['as_entered', 'level']).default('as_entered'),
});

// POST /reserve-funds/:id/import — an existing spreadsheet (xlsx/csv) as a base64 data URL.
// Capped below the Express body limit so an oversized file is rejected with a message, not a 413.
export const importSpreadsheetSchema = z.object({
  content: z.string().min(1).max(30_000_000, 'That spreadsheet is too large (about 22 MB max).'),
  filename: z.string().trim().max(300).optional(),
  mime: z.string().trim().max(120).optional(),
});

export default {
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
};

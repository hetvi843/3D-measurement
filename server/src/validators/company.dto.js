// ASC 3D Takeoff — Company Management request DTOs + validation schemas (Zod).
//
// Backs the SUPER_ADMIN-only Company Management module (server/src/companies/*). Each schema
// validates AND normalizes one request payload so the controller/service receive clean,
// typed input. Company is the tenant root; only a SUPER_ADMIN may create/edit/delete one
// (enforced at the route with requireRole — a valid payload is not the same as an allowed
// action). Rules here mirror the frontend helper (client/src/utils/companyForm.js).

import { z } from 'zod';

// Mirrors the Prisma CompanyStatus enum.
export const COMPANY_STATUSES = ['ACTIVE', 'SUSPENDED', 'INACTIVE'];

// Columns the list may be sorted by. Whitelisted so an arbitrary client value can never
// reach Prisma's orderBy (injection-safe). Mirrors the sortable columns in the UI.
export const COMPANY_SORT_FIELDS = ['name', 'slug', 'status', 'createdAt', 'updatedAt'];

// A URL-safe slug: lowercase letters, digits and single hyphens. Derived from the name when
// the client omits it (see slugify below), so it is optional on create.
const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters')
  .max(80, 'Slug is too long')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens only');

const nameField = z
  .string({ required_error: 'Company name is required' })
  .trim()
  .min(1, 'Company name is required')
  .max(200, 'Company name must be 200 characters or fewer');

const statusField = z.enum(COMPANY_STATUSES, {
  errorMap: () => ({ message: 'Select a valid status' }),
});

// POST /companies — create. Slug optional (auto-generated from name when blank).
export const createCompanySchema = z
  .object({
    name: nameField,
    slug: slugField.optional(),
    status: statusField.default('ACTIVE'),
  })
  .strict();

// PUT /companies/:id — partial update. Reject an empty payload so a no-op PUT is a 400.
export const updateCompanySchema = z
  .object({
    name: nameField,
    slug: slugField,
    status: statusField,
  })
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

// PATCH /companies/:id/status — activate / deactivate (or suspend).
export const updateCompanyStatusSchema = z
  .object({
    status: statusField,
  })
  .strict();

// Route params: :id must be a UUID.
export const companyIdParamSchema = z.object({
  id: z.string().uuid('Company id must be a valid UUID'),
});

// GET /companies — filtering + pagination + sort. Every field is optional: called WITHOUT
// pagination params it returns the full flat list (used by the tenant/company pickers); with
// a `page` it returns the paginated management envelope (see CompanyService.list).
export const listCompaniesQuerySchema = z.object({
  search: z.string().trim().max(200).optional(), // matches name or slug
  status: statusField.optional(),
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  sortBy: z.enum(COMPANY_SORT_FIELDS).default('name'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/**
 * Derive a URL-safe slug from a company name (e.g. "Aquila Plumbing & Co." → "aquila-plumbing-co").
 * Used server-side when the client omits an explicit slug.
 * @param {string} name
 * @returns {string}
 */
export function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/[^a-z0-9]+/g, '-') // non-alphanumerics → hyphen
    .replace(/^-+|-+$/g, '') // trim leading/trailing hyphens
    .slice(0, 80);
}

export default {
  createCompanySchema,
  updateCompanySchema,
  updateCompanyStatusSchema,
  companyIdParamSchema,
  listCompaniesQuerySchema,
  COMPANY_STATUSES,
  COMPANY_SORT_FIELDS,
  slugify,
};

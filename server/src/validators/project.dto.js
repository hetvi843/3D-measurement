// ASC 3D Takeoff — Project request DTOs + validation schemas (Zod).
//
// Project is now the PARENT object of the workflow (see schema.prisma `Project`): every
// uploaded drawing, room, measurement, export, building and asset rolls up to a Project.
// The model is intentionally lean — a Project is identified by its name and carries an
// optional description and a lifecycle status.
//
// Strings are trimmed; empty optional strings are normalized to null so the column stores
// NULL rather than "".

import { z } from 'zod';

export const PROJECT_STATUSES = ['ACTIVE', 'ARCHIVED'];

// Columns the list may be sorted by. Whitelisted so an arbitrary client value can never
// reach Prisma's orderBy (injection-safe).
export const PROJECT_SORT_FIELDS = ['name', 'status', 'createdAt', 'updatedAt'];

// Optional, trimmed string that becomes null when blank/omitted.
const optionalText = (max = 2000) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullish();

// Composed flat shape used by both create and update.
const projectBody = z.object({
  name: z.string().trim().min(1, 'Project name is required').max(255),
  description: optionalText(2000),
  status: z.enum(PROJECT_STATUSES).default('ACTIVE'),
});

// POST /projects — name required, everything else optional (status defaults to ACTIVE).
export const createProjectSchema = projectBody.strict();

// PUT /projects/:id — partial update; reject an empty payload so a no-op PUT is a 400.
export const updateProjectSchema = projectBody
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

// Route params: :id must be a UUID.
export const projectIdParamSchema = z.object({
  id: z.string().uuid('Project id must be a valid UUID'),
});

// GET /projects — filtering + pagination.
export const listProjectsQuerySchema = z.object({
  status: z.enum(PROJECT_STATUSES).optional(),
  search: z.string().trim().max(255).optional(), // matches name
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  sortBy: z.enum(PROJECT_SORT_FIELDS).default('name'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export default {
  createProjectSchema,
  updateProjectSchema,
  projectIdParamSchema,
  listProjectsQuerySchema,
  PROJECT_STATUSES,
  PROJECT_SORT_FIELDS,
};

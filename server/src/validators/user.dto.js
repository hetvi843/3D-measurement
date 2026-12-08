// ASC 3D Takeoff — User Management request DTOs + validation schemas (Zod).
//
// Backs the Settings → User Management module (server/src/users/*). Each schema validates
// AND normalizes one request payload so controllers/services receive clean, typed input.
// Rules here mirror the frontend helper (client/src/utils/userForm.js) — keep them in sync.
//
// Notes:
//   • email is trimmed + lowercased to match how users are stored/looked up.
//   • role/company authorization (who may assign SUPER_ADMIN, cross-company writes) is a
//     BUSINESS rule enforced in UserManagementService, NOT here — a valid enum value is not
//     the same as an allowed one.
//   • password DELIVERY is a mode flag, never a plaintext password in the body: an admin
//     either has a temporary password generated (returned once) or triggers a reset link
//     (reuses the existing PasswordResetService). No admin-chosen passwords cross the wire.

import { z } from 'zod';
import { newPasswordSchema } from './auth.dto.js';

// The role set this module manages (mirrors the Prisma Role enum).
export const USER_ROLES = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'INSPECTOR', 'VIEWER'];

// Columns the list may be sorted by. Whitelisted so an arbitrary client value can never
// reach Prisma's orderBy (injection-safe).
export const USER_SORT_FIELDS = [
  'firstName',
  'lastName',
  'email',
  'role',
  'isActive',
  'lastLoginAt',
  'createdAt',
];

// How a new/reset user's password is delivered.
export const PASSWORD_MODES = ['generate', 'invite']; // create
// reset existing: temporary (generated), manual (admin-chosen), link (emailed reset link).
export const RESET_MODES = ['temporary', 'manual', 'link'];

const nameField = (label) =>
  z
    .string({ required_error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(100, `${label} must be 100 characters or fewer`);

const emailField = z
  .string({ required_error: 'Email is required' })
  .trim()
  .toLowerCase()
  .email('A valid email address is required')
  .max(255, 'Email is too long');

// Optional, trimmed phone that becomes null when blank/omitted. Loose format (international
// numbers vary) — just length + an allowed-character guard.
const phoneField = z
  .string()
  .trim()
  .max(40, 'Phone number is too long')
  .regex(/^[0-9+()\-.\s]*$/, 'Phone number contains invalid characters')
  .transform((v) => (v === '' ? null : v))
  .nullish();

// A tenant company id (UUID). Required when a SUPER_ADMIN creates a non-super user; ignored
// for COMPANY_ADMIN (forced to their own company by the service).
const companyIdField = z.string().uuid('Company id must be a valid UUID');

const roleField = z.enum(USER_ROLES, {
  errorMap: () => ({ message: 'Select a valid role' }),
});

// POST /users — create.
export const createUserSchema = z
  .object({
    firstName: nameField('First name'),
    lastName: nameField('Last name'),
    email: emailField,
    phone: phoneField,
    role: roleField,
    companyId: companyIdField.nullish(),
    isActive: z.boolean().default(true),
    passwordMode: z.enum(PASSWORD_MODES).default('generate'),
  })
  .strict();

// PUT /users/:id — partial update. Email is intentionally NOT editable here. Reject an
// empty payload so a no-op PUT is a 400.
export const updateUserSchema = z
  .object({
    firstName: nameField('First name'),
    lastName: nameField('Last name'),
    phone: phoneField,
    role: roleField,
    companyId: companyIdField.nullish(),
    isActive: z.boolean(),
  })
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

// PATCH /users/:id/status — activate / deactivate.
export const updateUserStatusSchema = z
  .object({
    isActive: z.boolean({ required_error: 'isActive is required' }),
  })
  .strict();

// POST /users/:id/reset-password — choose how the reset is delivered.
// `password` is required (and policy-checked) only for the 'manual' mode where the admin sets
// a specific password; it must be absent for temporary/link so a password never crosses the
// wire unnecessarily.
export const resetUserPasswordSchema = z
  .object({
    mode: z.enum(RESET_MODES).default('temporary'),
    password: newPasswordSchema.optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.mode === 'manual' && !val.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message: 'A password is required when setting a manual password',
      });
    }
    if (val.mode !== 'manual' && val.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message: 'password is only allowed with mode "manual"',
      });
    }
  });

// Route params: :id must be a UUID.
export const userIdParamSchema = z.object({
  id: z.string().uuid('User id must be a valid UUID'),
});

// GET /users — filtering + pagination + sort.
export const listUsersQuerySchema = z.object({
  search: z.string().trim().max(255).optional(), // matches name or email
  role: z.enum(USER_ROLES).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  companyId: z.string().uuid().optional(), // SUPER_ADMIN may narrow to one company
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  sortBy: z.enum(USER_SORT_FIELDS).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export default {
  createUserSchema,
  updateUserSchema,
  updateUserStatusSchema,
  resetUserPasswordSchema,
  userIdParamSchema,
  listUsersQuerySchema,
  USER_ROLES,
  USER_SORT_FIELDS,
  PASSWORD_MODES,
  RESET_MODES,
};

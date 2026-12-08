// ASC 3D Takeoff — auth request DTOs + validation schemas (Zod).
//
// Each schema validates AND normalizes one request body. Controllers call `.parse()`
// (via the `validate` middleware) so handlers receive clean, typed input. Keeping the
// rules here — not scattered in handlers — makes the API contract a single read.

import { z } from 'zod';

// Login: email is lowercased/trimmed to match how UserRepository looks users up.
// Password is only length-bounded here (no composition rules) — credential *policy*
// belongs to registration/password-change, which this phase does not implement.
export const loginSchema = z.object({
  email: z
    .string({ required_error: 'Email is required' })
    .trim()
    .toLowerCase()
    .email('A valid email address is required'),
  password: z
    .string({ required_error: 'Password is required' })
    .min(1, 'Password is required')
    .max(200, 'Password is too long'),
});

// Refresh & logout read the token from the httpOnly cookie, so their bodies are empty.
// An explicit empty-object schema documents that and rejects unexpected payloads.
export const refreshSchema = z.object({}).strict();
export const logoutSchema = z.object({}).strict();

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

// Password policy for a NEW password (reset / future change-password). Unlike login —
// which only length-bounds the input — setting a password enforces real strength rules.
export const newPasswordSchema = z
  .string({ required_error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters')
  .max(200, 'Password is too long')
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/[0-9]/, 'Password must contain a number');

// Opaque reset token from the emailed link. base64url-ish, bounded to sane lengths.
const resetTokenSchema = z
  .string({ required_error: 'Reset token is required' })
  .trim()
  .min(20, 'Invalid reset token')
  .max(512, 'Invalid reset token');

// POST /auth/forgot-password — accepts an email. Always answered generically.
export const forgotPasswordSchema = z.object({
  email: z
    .string({ required_error: 'Email is required' })
    .trim()
    .toLowerCase()
    .email('A valid email address is required'),
});

// GET /auth/verify-reset-token?token=... — token comes from the query string.
export const verifyResetTokenSchema = z.object({
  token: resetTokenSchema,
});

// POST /auth/reset-password — token + new password (confirmation is checked client-side).
export const resetPasswordSchema = z.object({
  token: resetTokenSchema,
  password: newPasswordSchema,
});

// POST /auth/change-password — authenticated self-service password change. The current
// password is only length-bounded (it is verified against the stored hash, not policy);
// the new password must satisfy the full strength policy and differ from the current one.
export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ required_error: 'Current password is required' })
      .min(1, 'Current password is required')
      .max(200, 'Password is too long'),
    newPassword: newPasswordSchema,
  })
  .strict()
  .refine((d) => d.currentPassword !== d.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from your current password',
  });

/** @typedef {z.infer<typeof loginSchema>} LoginDTO */
/** @typedef {z.infer<typeof forgotPasswordSchema>} ForgotPasswordDTO */
/** @typedef {z.infer<typeof resetPasswordSchema>} ResetPasswordDTO */

export default {
  loginSchema,
  refreshSchema,
  logoutSchema,
  forgotPasswordSchema,
  verifyResetTokenSchema,
  resetPasswordSchema,
  changePasswordSchema,
};

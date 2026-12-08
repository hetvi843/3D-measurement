// ASC 3D Takeoff — auth router.
//
// Wires the four auth endpoints to validation + the controller. Mount under `/auth`:
//
//     import { authRouter } from './src/routes/auth.routes.js';
//     app.use('/auth', authRouter);
//
//   POST /auth/login               public            email + password  → access token (+ rt cookie)
//   POST /auth/refresh             public (cookie)   rotate refresh    → new access token
//   POST /auth/logout              public (cookie)   revoke session
//   GET  /auth/me                  authenticated     current principal
//   POST /auth/forgot-password     public            email             → generic 200 (link logged)
//   GET  /auth/verify-reset-token  public            ?token=...        → { valid }
//   POST /auth/reset-password      public            token + password  → set new password

import { Router } from 'express';
import { authController } from '../auth/auth.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  loginSchema,
  refreshSchema,
  logoutSchema,
  forgotPasswordSchema,
  verifyResetTokenSchema,
  resetPasswordSchema,
  changePasswordSchema,
} from '../validators/auth.dto.js';

export const authRouter = Router();

authRouter.post('/login', validate(loginSchema), asyncHandler(authController.login));
authRouter.post('/refresh', validate(refreshSchema), asyncHandler(authController.refresh));
authRouter.post('/logout', validate(logoutSchema), asyncHandler(authController.logout));
authRouter.get('/me', authenticate, asyncHandler(authController.me));

// Authenticated self-service password change (current + new password). Requires a live
// access token; revokes all sessions on success.
authRouter.post(
  '/change-password',
  authenticate,
  validate(changePasswordSchema),
  asyncHandler(authController.changePassword)
);

// Password reset (all public — the token IS the credential).
authRouter.post(
  '/forgot-password',
  validate(forgotPasswordSchema),
  asyncHandler(authController.forgotPassword)
);
authRouter.get(
  '/verify-reset-token',
  validate(verifyResetTokenSchema, 'query'),
  asyncHandler(authController.verifyResetToken)
);
authRouter.post(
  '/reset-password',
  validate(resetPasswordSchema),
  asyncHandler(authController.resetPassword)
);

export default authRouter;

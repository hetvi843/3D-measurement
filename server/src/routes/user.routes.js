// ASC 3D Takeoff — User Management router.
//
// Self-contained: authenticate → per-route validation + role checks → handler → its OWN
// error handler, so it can be mounted anywhere without depending on app-level middleware
// ordering. It deliberately does NOT apply resolveTenant: UserManagementService builds its
// own TenantContext from req.auth (global for a SUPER_ADMIN so they can manage every
// company's users; scoped for a COMPANY_ADMIN) — the same approach as the companies router.
//
//   GET    /users                    list        (SUPER_ADMIN | COMPANY_ADMIN | INSPECTOR)
//   GET    /users/:id                read one     (SUPER_ADMIN | COMPANY_ADMIN | INSPECTOR)
//   POST   /users                    create       (SUPER_ADMIN | COMPANY_ADMIN)
//   PUT    /users/:id                update       (SUPER_ADMIN | COMPANY_ADMIN)
//   PATCH  /users/:id/status         activate/deactivate (SUPER_ADMIN | COMPANY_ADMIN)
//   POST   /users/:id/reset-password reset pw     (SUPER_ADMIN | COMPANY_ADMIN)
//   DELETE /users/:id                delete       (SUPER_ADMIN | COMPANY_ADMIN)
//
// Authorization model: reads are open to INSPECTOR (read-only, per spec); every mutation
// requires COMPANY_ADMIN; SUPER_ADMIN passes every gate (see requireRole). Finer rules
// (who may assign SUPER_ADMIN, cross-company writes, safety floors) live in the service.

import { Router } from 'express';
import { userController } from '../users/user.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createUserSchema,
  updateUserSchema,
  updateUserStatusSchema,
  resetUserPasswordSchema,
  userIdParamSchema,
  listUsersQuerySchema,
} from '../validators/user.dto.js';

export const userRouter = Router();

userRouter.use(authenticate);

userRouter.get(
  '/',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(listUsersQuerySchema, 'query'),
  asyncHandler(userController.list)
);

userRouter.get(
  '/:id',
  requireRole('COMPANY_ADMIN', 'INSPECTOR'),
  validate(userIdParamSchema, 'params'),
  asyncHandler(userController.getOne)
);

userRouter.post(
  '/',
  requireRole('COMPANY_ADMIN'),
  validate(createUserSchema),
  asyncHandler(userController.create)
);

userRouter.put(
  '/:id',
  requireRole('COMPANY_ADMIN'),
  validate(userIdParamSchema, 'params'),
  validate(updateUserSchema),
  asyncHandler(userController.update)
);

userRouter.patch(
  '/:id/status',
  requireRole('COMPANY_ADMIN'),
  validate(userIdParamSchema, 'params'),
  validate(updateUserStatusSchema),
  asyncHandler(userController.setStatus)
);

userRouter.post(
  '/:id/reset-password',
  requireRole('COMPANY_ADMIN'),
  validate(userIdParamSchema, 'params'),
  validate(resetUserPasswordSchema),
  asyncHandler(userController.resetPassword)
);

userRouter.delete(
  '/:id',
  requireRole('COMPANY_ADMIN'),
  validate(userIdParamSchema, 'params'),
  asyncHandler(userController.remove)
);

// Module-local error handler: AppErrors → JSON envelope, unexpected → masked 500.
userRouter.use(errorHandler);

export default userRouter;

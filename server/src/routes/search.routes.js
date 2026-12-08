// ASC 3D Takeoff — Global Search router.
//
// Self-contained: applies authentication + tenant resolution for the module, validates the
// query, then registers its OWN error handler so it can be mounted in any order.
//
//   GET /search?q=<term>   grouped cross-entity search (any authenticated tenant user)
//
// Read-only: every authenticated tenant user may search their own tenant's data. Results are
// tenant-scoped by the same scoped client + RLS as every other module (SUPER_ADMIN searches
// within the selected company via X-Company-Id).

import { Router } from 'express';
import { searchController } from '../search/search.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { searchQuerySchema } from '../validators/search.dto.js';

export const searchRouter = Router();

searchRouter.use(authenticate, resolveTenant);

searchRouter.get(
  '/',
  validate(searchQuerySchema, 'query'),
  asyncHandler(searchController.search)
);

// Module-local error handler: AppErrors → JSON envelope, unexpected → masked 500.
searchRouter.use(errorHandler);

export default searchRouter;

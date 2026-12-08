// ASC 3D Takeoff — auth module barrel + Express wiring helper.
//
// `mountAuth(app)` attaches the cookie parser (refresh tokens live in a cookie), the
// /auth router, and finally the auth error handler. Call it once during app setup:
//
//     import { mountAuth } from './src/auth/index.js';
//     mountAuth(app);   // after express.json(), before the catch-all 404
//
// Individual pieces are also re-exported for direct use/testing.

import cookieParser from 'cookie-parser';
import { authRouter } from '../routes/auth.routes.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { assertProdSecrets } from './auth.config.js';

export function mountAuth(app, { basePath = '/auth' } = {}) {
  assertProdSecrets(); // refuse to boot prod on dev secrets
  app.use(cookieParser());
  app.use(basePath, authRouter);
  app.use(errorHandler); // typed AuthError → JSON envelope
  return app;
}

export { authRouter } from '../routes/auth.routes.js';
export { authenticate } from '../middleware/authenticate.js';
export { requireRole, ROLES } from '../middleware/requireRole.js';
export { authService } from '../services/AuthService.js';
export { authConfig } from './auth.config.js';
export * from './auth.errors.js';

export default mountAuth;

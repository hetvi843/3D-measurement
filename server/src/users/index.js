// ASC 3D Takeoff — User Management module barrel + Express wiring helper.
//
// `mountUsers(app)` attaches the user-management router at /users. The router is
// self-contained (authenticate + per-route role/validation + its own error handler), so
// this just needs `express.json()` to have run upstream.
//
//     import { mountUsers } from './src/users/index.js';
//     mountUsers(app, { basePath: '/api/users' });
//
// Individual pieces are re-exported for direct use/testing.

import { userRouter } from '../routes/user.routes.js';

export function mountUsers(app, { basePath = '/users' } = {}) {
  app.use(basePath, userRouter);
  return app;
}

export { userRouter } from '../routes/user.routes.js';
export { userController } from './user.controller.js';
export {
  userManagementService,
  UserManagementService,
} from '../services/UserManagementService.js';
export {
  userManagementRepository,
  UserManagementRepository,
} from '../repositories/UserManagementRepository.js';

export default mountUsers;

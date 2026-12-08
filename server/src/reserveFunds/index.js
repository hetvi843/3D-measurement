// ASC 3D Takeoff — Reserve Fund module barrel + Express wiring helper.
//
// `mountReserveFunds(app)` attaches the reserve fund router at /reserve-funds. The router is
// self-contained (authenticate + resolveTenant + its own error handler), so this just needs
// `express.json()` to have run upstream.
//
//     import { mountReserveFunds } from './src/reserveFunds/index.js';
//     mountReserveFunds(app);
//
// Individual pieces are re-exported for direct use/testing.

import { reserveFundRouter } from '../routes/reserveFund.routes.js';

export function mountReserveFunds(app, { basePath = '/reserve-funds' } = {}) {
  app.use(basePath, reserveFundRouter);
  return app;
}

export { reserveFundRouter } from '../routes/reserveFund.routes.js';
export { reserveFundController } from './reserveFund.controller.js';
export { reserveFundService, ReserveFundService } from '../services/ReserveFundService.js';
export {
  reserveFundRepository,
  ReserveFundRepository,
} from '../repositories/ReserveFundRepository.js';

export default mountReserveFunds;

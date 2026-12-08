// ASC 3D Takeoff — Building module barrel + Express wiring helper.
//
// `mountBuildings(app)` attaches the building router at /buildings. The router is
// self-contained (authenticate + resolveTenant + its own error handler), so this just
// needs `express.json()` to have run upstream.
//
//     import { mountBuildings } from './src/buildings/index.js';
//     mountBuildings(app);
//
// Individual pieces are re-exported for direct use/testing.

import { buildingRouter } from '../routes/building.routes.js';

export function mountBuildings(app, { basePath = '/buildings' } = {}) {
  app.use(basePath, buildingRouter);
  return app;
}

export { buildingRouter } from '../routes/building.routes.js';
export { buildingController } from './building.controller.js';
export { buildingService, BuildingService } from '../services/BuildingService.js';
export { buildingRepository, BuildingRepository } from '../repositories/BuildingRepository.js';

export default mountBuildings;

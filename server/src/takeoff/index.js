// ASC 3D Takeoff — Takeoff module barrel + Express wiring helper.
//
// `mountTakeoff(app)` attaches the takeoff router under /api/projects (its routes are all
// /:id/<sub>, so it composes with the Project module). The router is self-contained.

import { takeoffRouter } from '../routes/takeoff.routes.js';

export function mountTakeoff(app, { basePath = '/projects' } = {}) {
  app.use(basePath, takeoffRouter);
  return app;
}

export { takeoffRouter } from '../routes/takeoff.routes.js';
export { takeoffController } from './takeoff.controller.js';
export { takeoffService, TakeoffService } from '../services/TakeoffService.js';
export { takeoffRepository, TakeoffRepository } from '../repositories/TakeoffRepository.js';

export default mountTakeoff;

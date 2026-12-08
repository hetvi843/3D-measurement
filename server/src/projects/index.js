// ASC 3D Takeoff — Project module barrel + Express wiring helper.
//
// `mountProjects(app)` attaches the project router at /projects. The router is
// self-contained (authenticate + resolveTenant + its own error handler), so this just
// needs `express.json()` to have run upstream.
//
//     import { mountProjects } from './src/projects/index.js';
//     mountProjects(app);
//
// Individual pieces are re-exported for direct use/testing.

import { projectRouter } from '../routes/project.routes.js';

export function mountProjects(app, { basePath = '/projects' } = {}) {
  app.use(basePath, projectRouter);
  return app;
}

export { projectRouter } from '../routes/project.routes.js';
export { projectController } from './project.controller.js';
export { projectService, ProjectService } from '../services/ProjectService.js';
export { projectRepository, ProjectRepository } from '../repositories/ProjectRepository.js';

export default mountProjects;

// ASC 3D Takeoff — Assessment module barrel + Express wiring helper.
//
// `mountAssessments(app)` attaches the assessment router at /assessments. The router is
// self-contained (authenticate + resolveTenant + its own error handler), so this just
// needs `express.json()` to have run upstream.
//
//     import { mountAssessments } from './src/assessments/index.js';
//     mountAssessments(app);
//
// Individual pieces are re-exported for direct use/testing.

import { assessmentRouter } from '../routes/assessment.routes.js';

export function mountAssessments(app, { basePath = '/assessments' } = {}) {
  app.use(basePath, assessmentRouter);
  return app;
}

export { assessmentRouter } from '../routes/assessment.routes.js';
export { assessmentController } from './assessment.controller.js';
export { assessmentService, AssessmentService } from '../services/AssessmentService.js';
export {
  assessmentRepository,
  AssessmentRepository,
} from '../repositories/AssessmentRepository.js';

export default mountAssessments;

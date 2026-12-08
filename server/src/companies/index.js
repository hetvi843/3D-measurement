// ASC 3D Takeoff — Company module barrel + Express wiring helper.
//
// `mountCompanies(app)` attaches the (SUPER_ADMIN-only) companies router at /companies.
// Self-contained router (authenticate + role + own error handler).

import { companyRouter } from '../routes/company.routes.js';

export function mountCompanies(app, { basePath = '/companies' } = {}) {
  app.use(basePath, companyRouter);
  return app;
}

export { companyRouter } from '../routes/company.routes.js';
export { companyController } from './company.controller.js';
export { companyService, CompanyService } from '../services/CompanyService.js';

export default mountCompanies;

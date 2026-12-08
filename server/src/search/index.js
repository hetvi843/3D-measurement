// ASC 3D Takeoff — Search module barrel + Express wiring helper.
//
// `mountSearch(app)` attaches the search router at /api/search. The router is
// self-contained (authenticate + resolveTenant + its own error handler), so this just
// needs `express.json()` to have run upstream.
//
//     import { mountSearch } from './src/search/index.js';
//     mountSearch(app, { basePath: '/api/search' });

import { searchRouter } from '../routes/search.routes.js';

export function mountSearch(app, { basePath = '/search' } = {}) {
  app.use(basePath, searchRouter);
  return app;
}

export { searchRouter } from '../routes/search.routes.js';
export { searchController } from './search.controller.js';
export { searchService, SearchService } from '../services/SearchService.js';
export { searchRepository, SearchRepository } from '../repositories/SearchRepository.js';

export default mountSearch;

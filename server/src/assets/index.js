// ASC 3D Takeoff — Asset module barrel + Express wiring helper.
//
// `mountAssets(app)` attaches the asset router at /assets. The router is self-contained
// (authenticate + resolveTenant + its own error handler), so this just needs
// `express.json()` to have run upstream.
//
//     import { mountAssets } from './src/assets/index.js';
//     mountAssets(app);
//
// Individual pieces are re-exported for direct use/testing.

import { assetRouter } from '../routes/asset.routes.js';

export function mountAssets(app, { basePath = '/assets' } = {}) {
  app.use(basePath, assetRouter);
  return app;
}

export { assetRouter } from '../routes/asset.routes.js';
export { assetController } from './asset.controller.js';
export { assetService, AssetService } from '../services/AssetService.js';
export { assetRepository, AssetRepository } from '../repositories/AssetRepository.js';

export default mountAssets;

// ASC 3D Takeoff — Asset lookups module barrel + Express wiring helper.
//
// `mountAssetLookups(app)` attaches the configurable asset-lookup router (Category / Type /
// Condition / Manufacturer CRUD). Self-contained (authenticate + resolveTenant + own error
// handler); needs `express.json()` upstream.

import { assetLookupRouter } from '../routes/assetLookup.routes.js';

export function mountAssetLookups(app, { basePath = '/asset-lookups' } = {}) {
  app.use(basePath, assetLookupRouter);
  return app;
}

export { assetLookupRouter } from '../routes/assetLookup.routes.js';
export { assetLookupController } from './assetLookup.controller.js';
export { assetLookupService, AssetLookupService } from '../services/AssetLookupService.js';
export { LOOKUP_KINDS, LOOKUP_KIND_NAMES } from './lookup.config.js';

export default mountAssetLookups;

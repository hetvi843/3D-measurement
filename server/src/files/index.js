// ASC 3D Takeoff — file-serving module (tenant-scoped binary downloads).
//
// Serves takeoff page images stored on the storage volume. A file is only served if a
// takeoff page row in the CALLER'S tenant references its storage key (fullImageKey /
// thumbnailKey), so one tenant can never read another tenant's files even if they guess a
// key. Auth accepts a header OR a ?token= query param (so <img src> works).
//
//     GET /api/files/:key   →  the image bytes (200) or 404

import { Router } from 'express';
import { fileAuthenticate } from '../middleware/fileAuthenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { resolveKeyPath, contentTypeForKey, fileExists } from '../lib/fileStorage.js';
import { NotFoundError } from '../lib/AppError.js';

export const filesRouter = Router();

filesRouter.use(fileAuthenticate, resolveTenant);

filesRouter.get(
  '/:key',
  asyncHandler(async (req, res) => {
    const { key } = req.params;
    const abs = resolveKeyPath(key);
    if (!abs) throw new NotFoundError('File not found', 'FILE_NOT_FOUND');

    // Ownership: something in THIS tenant must reference the key (RLS + app-layer scoping) —
    // a page image, or a drawing's original PDF. The source PDF is included because the preview
    // opens the real uploaded document rather than a re-rendered thumbnail; the check is the
    // same one, over one more column, so guessing a key still yields a 404.
    const owned = await scopedTransaction(req.tenant, async (db) => {
      const page = await db.takeoffPage.findFirst({
        where: { OR: [{ fullImageKey: key }, { thumbnailKey: key }] },
        select: { id: true },
      });
      if (page) return page;
      return db.takeoffDrawing.findFirst({
        where: { sourceFileKey: key, deletedAt: null },
        select: { id: true },
      });
    });
    if (!owned) throw new NotFoundError('File not found', 'FILE_NOT_FOUND');

    if (!(await fileExists(key))) {
      throw new NotFoundError('File not found', 'FILE_NOT_FOUND');
    }

    res.setHeader('Content-Type', contentTypeForKey(key));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(abs);
  })
);

filesRouter.use(errorHandler);

export function mountFiles(app, { basePath = '/files' } = {}) {
  app.use(basePath, filesRouter);
  return app;
}

export default mountFiles;

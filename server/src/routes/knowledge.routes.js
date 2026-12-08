// ASC 3D Takeoff — Knowledge / SCOUT router.
//
// Self-contained (authenticate + resolveTenant + per-route validation/role + its own error
// handler), mounted at /api/knowledge.
//
//   GET    /knowledge/status                        what SCOUT can do (retrieval / synthesis)
//   GET    /knowledge/sources                       the knowledge sources this tenant can see
//   POST   /knowledge/sources                       register one                       (WRITE)
//   PUT    /knowledge/sources/:id                   update it                          (WRITE)
//   DELETE /knowledge/sources/:id                   remove it (and its documents)      (ADMIN)
//   POST   /knowledge/sources/:id/documents         ingest a document into it          (WRITE)
//   GET    /knowledge/documents                     the documents
//   DELETE /knowledge/documents/:id                 remove one                         (WRITE)
//   GET    /knowledge/search                        ranked, cited passages
//   POST   /knowledge/ask                           SCOUT answers, grounded in them
//   GET    /knowledge/projects/:projectId/context   a project's knowledge, in one call
//
// READS are open to any authenticated tenant user: the entire point of a central repository is
// that the whole company can consult it. WRITES require an elevated role — knowledge that anyone
// can edit is knowledge nobody can rely on, and a building code with a quietly-wrong clause in it
// is worse than no building code at all. DELETING a whole source is an ADMIN act.

import { Router } from 'express';
import { knowledgeController } from '../knowledge/knowledge.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  sourceIdParamSchema,
  documentIdParamSchema,
  createSourceSchema,
  updateSourceSchema,
  ingestSchema,
  searchQuerySchema,
  askSchema,
  listSourcesQuerySchema,
  listDocumentsQuerySchema,
} from '../validators/knowledge.dto.js';

export const knowledgeRouter = Router();

knowledgeRouter.use(authenticate, resolveTenant);
knowledgeRouter.use(guardTenantMutations);

const writeRoles = ['COMPANY_ADMIN', 'INSPECTOR'];
const adminRoles = ['COMPANY_ADMIN'];

// --- capability -------------------------------------------------------------

knowledgeRouter.get('/status', asyncHandler(knowledgeController.status));

// --- retrieval (reads) ------------------------------------------------------
// Registered before the `/sources/:id` family so `/search` can never be read as an id.

knowledgeRouter.get(
  '/search',
  validate(searchQuerySchema, 'query'),
  asyncHandler(knowledgeController.search)
);

knowledgeRouter.post('/ask', validate(askSchema), asyncHandler(knowledgeController.ask));

knowledgeRouter.get(
  '/projects/:projectId/context',
  asyncHandler(knowledgeController.projectContext)
);

// --- sources ----------------------------------------------------------------

knowledgeRouter.get(
  '/sources',
  validate(listSourcesQuerySchema, 'query'),
  asyncHandler(knowledgeController.listSources)
);

knowledgeRouter.post(
  '/sources',
  requireRole(...writeRoles),
  validate(createSourceSchema),
  asyncHandler(knowledgeController.createSource)
);

knowledgeRouter.post(
  '/sources/:id/documents',
  requireRole(...writeRoles),
  validate(sourceIdParamSchema, 'params'),
  validate(ingestSchema),
  asyncHandler(knowledgeController.ingest)
);

knowledgeRouter.put(
  '/sources/:id',
  requireRole(...writeRoles),
  validate(sourceIdParamSchema, 'params'),
  validate(updateSourceSchema),
  asyncHandler(knowledgeController.updateSource)
);

// Archive a source (soft-delete): it and its documents are preserved, just hidden and no longer
// retrieved. Kept as DELETE for API compatibility, but it never physically removes anything.
knowledgeRouter.delete(
  '/sources/:id',
  requireRole(...adminRoles),
  validate(sourceIdParamSchema, 'params'),
  asyncHandler(knowledgeController.archiveSource)
);

// Restore an archived source, with all its knowledge intact.
knowledgeRouter.post(
  '/sources/:id/restore',
  requireRole(...adminRoles),
  validate(sourceIdParamSchema, 'params'),
  asyncHandler(knowledgeController.restoreSource)
);

// --- documents --------------------------------------------------------------

knowledgeRouter.get(
  '/documents',
  validate(listDocumentsQuerySchema, 'query'),
  asyncHandler(knowledgeController.listDocuments)
);

knowledgeRouter.delete(
  '/documents/:id',
  requireRole(...writeRoles),
  validate(documentIdParamSchema, 'params'),
  asyncHandler(knowledgeController.deleteDocument)
);

knowledgeRouter.use(errorHandler);

export default knowledgeRouter;

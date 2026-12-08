// ASC 3D Takeoff — AI subsystem router.
//
// Self-contained (authenticate + resolveTenant + per-route validation/role + its own error
// handler), mounted at /api/ai.
//
//   GET    /ai/status                                   what the AI can currently do (any user)
//   GET    /ai/config                                   connected providers          (ADMIN)
//   PUT    /ai/config/:provider                         connect / update one         (ADMIN)
//   DELETE /ai/config/:provider                         disconnect (destroys the key)(ADMIN)
//   POST   /ai/config/:provider/default                 make it the default          (ADMIN)
//   POST   /ai/config/:provider/test                    Test Connection (a real call)(ADMIN)
//   (ADMIN = COMPANY_ADMIN | INSPECTOR — see `adminRoles` below.)
//   GET    /ai/projects/:projectId/context              ontology + knowledge + status
//   POST   /ai/analyze                                  run the pipeline for one page   (WRITE)
//   GET    /ai/runs/:id                                 one analysis run + its proposals
//   GET    /ai/projects/:projectId/runs                 recent runs
//   GET    /ai/projects/:projectId/proposals            the review queue
//   PUT    /ai/proposals/:id                            reshape / rename / reclassify   (WRITE)
//   POST   /ai/review                                   approve / reject                (WRITE)
//   GET    /ai/skills                                   the company's AI Skills          (ADMIN)
//   POST   /ai/skills                                   write one                        (ADMIN)
//   PUT    /ai/skills/:id                               edit / enable / disable it       (ADMIN)
//   DELETE /ai/skills/:id                               delete it                        (ADMIN)
//   POST   /ai/measurements                             link approved proposals → measurements
//   POST   /ai/learn                                    a correction teaches the project (WRITE)
//   POST   /ai/learn/apply                              apply it to the similar spaces   (WRITE)
//   GET    /ai/projects/:projectId/knowledge            the project's memory
//   GET    /ai/projects/:projectId/knowledge.md         …as Markdown
//   PUT    /ai/projects/:projectId/knowledge            replace it                       (WRITE)
//   PUT    /ai/projects/:projectId/knowledge/markdown   replace it from Markdown         (WRITE)
//   POST   /ai/projects/:projectId/knowledge/legend     merge detected legend entries    (WRITE)
//
// Reads are open to any authenticated tenant user; every WRITE requires an elevated role, the
// same gate the takeoff module uses — the AI must not let a VIEWER change a project's memory or
// approve a boundary. SUPER_ADMIN passes every gate.
//
// NOTE — this replaces the previous unauthenticated /api/detect-rooms, /api/analyze-scale,
// /api/measurement-help and /api/detect-features endpoints, which sat outside auth, outside
// tenancy, and called OpenAI/Gemini with hardcoded prompts and hardcoded model names.

import { Router } from 'express';
import { aiController } from '../ai/ai.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/resolveTenant.js';
import { guardTenantMutations } from '../middleware/requireScopedTenant.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  analyzeSchema,
  knowledgeUpdateSchema,
  knowledgeMarkdownSchema,
  mergeLegendSchema,
  updateProposalSchema,
  reviewSchema,
  attachMeasurementsSchema,
  learnSchema,
  applySimilarSchema,
  projectIdParamSchema,
  proposalIdParamSchema,
  runIdParamSchema,
  proposalListQuerySchema,
  runListQuerySchema,
  providerParamSchema,
  aiConfigSaveSchema,
  aiConfigTestSchema,
  aiSkillCreateSchema,
  aiSkillUpdateSchema,
  skillIdParamSchema,
} from '../validators/ai.dto.js';

export const aiRouter = Router();

aiRouter.use(authenticate, resolveTenant);
aiRouter.use(guardTenantMutations);

const writeRoles = ['COMPANY_ADMIN', 'INSPECTOR'];
// Settings → AI Configuration. Connecting a provider spends the company's money and sends its
// drawings to a third party, so it stays out of a VIEWER's reach — but an INSPECTOR is the role
// that actually runs the AI on a drawing, and the client asked for it to own that configuration
// too. Keys are still write-only (never returned), so widening this exposes no secret.
const adminRoles = ['COMPANY_ADMIN', 'INSPECTOR'];

// --- capability + context (reads) -------------------------------------------

aiRouter.get('/status', asyncHandler(aiController.status));

// --- Settings → AI Configuration (administrators only) ----------------------
//
// Registered BEFORE /runs/:id etc. so `/config` can never be mistaken for an id. Keys are stored
// encrypted and are never returned — see AiConfigService.

aiRouter.get('/config', requireRole(...adminRoles), asyncHandler(aiController.listConfig));

aiRouter.put(
  '/config/:provider',
  requireRole(...adminRoles),
  validate(providerParamSchema, 'params'),
  validate(aiConfigSaveSchema),
  asyncHandler(aiController.saveConfig)
);

aiRouter.delete(
  '/config/:provider',
  requireRole(...adminRoles),
  validate(providerParamSchema, 'params'),
  asyncHandler(aiController.removeConfig)
);

aiRouter.post(
  '/config/:provider/default',
  requireRole(...adminRoles),
  validate(providerParamSchema, 'params'),
  asyncHandler(aiController.setDefaultConfig)
);

aiRouter.post(
  '/config/:provider/test',
  requireRole(...adminRoles),
  validate(providerParamSchema, 'params'),
  validate(aiConfigTestSchema),
  asyncHandler(aiController.testConfig)
);

// --- AI Skills (TASK 3) ------------------------------------------------------
//
// Editable markdown definitions the model reads before every analysis. Same roles as the rest of
// AI Configuration: a skill changes how this company's drawings are interpreted, so writing one
// is an administrative act. Registered before the id routes for the same reason `/config` is.

aiRouter.get('/skills', requireRole(...adminRoles), asyncHandler(aiController.listSkills));

aiRouter.post(
  '/skills',
  requireRole(...adminRoles),
  validate(aiSkillCreateSchema),
  asyncHandler(aiController.createSkill)
);

aiRouter.put(
  '/skills/:id',
  requireRole(...adminRoles),
  validate(skillIdParamSchema, 'params'),
  validate(aiSkillUpdateSchema),
  asyncHandler(aiController.updateSkill)
);

aiRouter.delete(
  '/skills/:id',
  requireRole(...adminRoles),
  validate(skillIdParamSchema, 'params'),
  asyncHandler(aiController.removeSkill)
);

aiRouter.get(
  '/projects/:projectId/context',
  validate(projectIdParamSchema, 'params'),
  asyncHandler(aiController.context)
);

// --- analysis ---------------------------------------------------------------

aiRouter.post(
  '/analyze',
  requireRole(...writeRoles),
  validate(analyzeSchema),
  asyncHandler(aiController.analyze)
);

aiRouter.get('/runs/:id', validate(runIdParamSchema, 'params'), asyncHandler(aiController.getRun));

aiRouter.get(
  '/projects/:projectId/runs',
  validate(projectIdParamSchema, 'params'),
  validate(runListQuerySchema, 'query'),
  asyncHandler(aiController.listRuns)
);

// --- proposals + review -----------------------------------------------------

aiRouter.get(
  '/projects/:projectId/proposals',
  validate(projectIdParamSchema, 'params'),
  validate(proposalListQuerySchema, 'query'),
  asyncHandler(aiController.listProposals)
);

aiRouter.put(
  '/proposals/:id',
  requireRole(...writeRoles),
  validate(proposalIdParamSchema, 'params'),
  validate(updateProposalSchema),
  asyncHandler(aiController.updateProposal)
);

aiRouter.post(
  '/review',
  requireRole(...writeRoles),
  validate(reviewSchema),
  asyncHandler(aiController.review)
);

aiRouter.post(
  '/measurements',
  requireRole(...writeRoles),
  validate(attachMeasurementsSchema),
  asyncHandler(aiController.attachMeasurements)
);

// --- learning (TASK 11) -----------------------------------------------------

aiRouter.post(
  '/learn',
  requireRole(...writeRoles),
  validate(learnSchema),
  asyncHandler(aiController.learn)
);

aiRouter.post(
  '/learn/apply',
  requireRole(...writeRoles),
  validate(applySimilarSchema),
  asyncHandler(aiController.applySimilar)
);

// --- project knowledge (TASK 5/6) -------------------------------------------
// `/knowledge.md` is registered BEFORE `/knowledge` so Express matches the more specific path
// first — otherwise ".md" would be swallowed as part of the generic knowledge route.

aiRouter.get(
  '/projects/:projectId/knowledge.md',
  validate(projectIdParamSchema, 'params'),
  asyncHandler(aiController.getKnowledgeMarkdown)
);

aiRouter.get(
  '/projects/:projectId/knowledge',
  validate(projectIdParamSchema, 'params'),
  asyncHandler(aiController.getKnowledge)
);

aiRouter.put(
  '/projects/:projectId/knowledge/markdown',
  requireRole(...writeRoles),
  validate(projectIdParamSchema, 'params'),
  validate(knowledgeMarkdownSchema),
  asyncHandler(aiController.updateKnowledgeMarkdown)
);

aiRouter.put(
  '/projects/:projectId/knowledge',
  requireRole(...writeRoles),
  validate(projectIdParamSchema, 'params'),
  validate(knowledgeUpdateSchema),
  asyncHandler(aiController.updateKnowledge)
);

aiRouter.post(
  '/projects/:projectId/knowledge/legend',
  requireRole(...writeRoles),
  validate(projectIdParamSchema, 'params'),
  validate(mergeLegendSchema),
  asyncHandler(aiController.mergeLegend)
);

aiRouter.use(errorHandler);

export default aiRouter;

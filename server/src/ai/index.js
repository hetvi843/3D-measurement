// ASC 3D Takeoff — AI module barrel + Express wiring helper.
//
// `mountAi(app)` attaches the AI subsystem router. Self-contained (authenticate + resolveTenant
// + per-route roles + its own error handler); needs `express.json()` upstream.
//
// The subsystem in one paragraph: a provider-agnostic AI layer (OpenAI / Claude / Gemini /
// Azure / Mock behind one interface), an OCR layer with the same shape (PDF text layer /
// Tesseract / Google Vision / Azure Vision / OpenAI Vision), a real geometry engine that turns
// wall lines into closed regions, a prompt engine, a per-project Knowledge file, a
// deterministic classifier onto the SHARED building ontology, and a review workflow in which
// nothing the AI produces becomes a measurement until a person approves it.
//
// There is NO mock provider. Until an administrator connects one in Settings → AI Configuration
// (or the environment supplies one), the subsystem reports `configured: false` and refuses to
// analyse — it never fabricates a result to fill the gap.

import { aiRouter } from '../routes/ai.routes.js';

export function mountAi(app, { basePath = '/ai' } = {}) {
  app.use(basePath, aiRouter);
  return app;
}

export { aiRouter } from '../routes/ai.routes.js';
export { aiController } from './ai.controller.js';
export { aiService, AiService } from '../services/AiService.js';
export { aiConfigService, AiConfigService } from '../services/AiConfigService.js';
export { projectKnowledgeService, ProjectKnowledgeService } from '../services/ProjectKnowledgeService.js';
export { aiRepository, AiRepository } from '../repositories/AiRepository.js';

// Core (provider-agnostic) pieces — exported so they can be reused and tested in isolation.
export { aiConfig, loadAiConfig, describeAiConfig, AI_PROVIDERS, OCR_PROVIDERS } from './ai.config.js';
export { PROVIDER_CATALOG, providerMeta, missingFields } from './providerCatalog.js';
export { vectorizeRaster } from './geometry/rasterVectorizer.js';
export { AIProvider } from './providers/AIProvider.js';
export { resolveProvider, createProvider } from './providers/registry.js';
export { OcrProvider } from './ocr/OcrProvider.js';
export { resolveOcrProvider, createOcrProvider } from './ocr/ocrRegistry.js';
export { promptEngine, PromptEngine } from './prompts/PromptEngine.js';
export { extractBoundaries } from './geometry/boundaryEngine.js';
export { parseLegendRows } from './legend/legendParser.js';
export { ClassificationService } from './classification/ClassificationService.js';
export { LearningService } from './learning/LearningService.js';
export { BlueprintAnalysisPipeline } from './pipeline/BlueprintAnalysisPipeline.js';
export { describeConfidence, bandOf } from './confidence.js';
export {
  knowledgeSchema,
  defaultKnowledge,
  parseKnowledge,
} from './knowledge/knowledgeSchema.js';
export {
  renderKnowledgeMarkdown,
  parseKnowledgeMarkdown,
} from './knowledge/knowledgeMarkdown.js';

export default mountAi;

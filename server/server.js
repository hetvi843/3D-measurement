import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { mountAuth } from './src/auth/index.js';
import { mountCompanies } from './src/companies/index.js';
import { mountUsers } from './src/users/index.js';
import { mountProjects } from './src/projects/index.js';
import { mountTakeoff } from './src/takeoff/index.js';
import { mountFiles } from './src/files/index.js';
import { mountBuildings } from './src/buildings/index.js';
import { mountAssets } from './src/assets/index.js';
import { mountAssetLookups } from './src/assetLookups/index.js';
import { mountAssessments } from './src/assessments/index.js';
import { mountReserveFunds } from './src/reserveFunds/index.js';
import { mountSearch } from './src/search/index.js';
import { mountAi } from './src/ai/index.js';
import { mountKnowledge } from './src/knowledge/index.js';
import { describeAiConfig } from './src/ai/ai.config.js';
import { secretsAvailable } from './src/lib/secretBox.js';
import { emailService } from './src/services/EmailService.js';

dotenv.config({ path: '../.env' });

const app = express();
const PORT = process.env.PORT || 5001;

// Last-resort safety nets so a stray rejection/exception is logged rather than silently
// killing the process or surfacing as an "UnhandledPromiseRejection" warning. Request-scoped
// errors are already funneled through asyncHandler → errorHandler; these catch the rest.
process.on('unhandledRejection', (reason) => {
  console.error('[server] Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[server] Uncaught exception:', err);
});

// Behind nginx in production: makes req.ip reflect the real client (recorded against
// refresh tokens) and lets `secure` cookies work over the proxied TLS connection.
app.set('trust proxy', 1);

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// All application APIs are mounted under /api/* so the paths NEVER collide with the SPA's
// client-side routes (e.g. the SPA route /buildings vs the API /api/buildings). This lets
// nginx send every non-/api request to the SPA (history fallback) while /api/* goes to
// this server. The AI endpoints below were already under /api.

// Authentication foundation: cookie parser + /api/auth routes + auth error handler.
// (Argon2id + JWT access tokens + httpOnly refresh-token cookies — see
// docs/AUTHENTICATION_ARCHITECTURE.md.)
mountAuth(app, { basePath: '/api/auth' });

// Companies listing (SUPER_ADMIN only) at /api/companies — used by the frontend tenant
// bootstrap so a super admin can select the company they act within (X-Company-Id). This
// is a read-only addition; it does NOT change any tenant guard, role or RLS behavior.
mountCompanies(app, { basePath: '/api/companies' });

// User Management module (Settings → User Management) at /api/users. SUPER_ADMIN manages
// every company's users; COMPANY_ADMIN manages only their own company's; INSPECTOR is
// read-only. The service derives its own TenantContext from the principal (like companies),
// so the router is self-contained (authenticate + per-route role/validation + own error
// handler) and does NOT use resolveTenant. Reuses the existing auth + password-reset
// services (no duplicated hashing / token logic). See docs/USER_MANAGEMENT.md.
mountUsers(app, { basePath: '/api/users' });

// Project module: tenant-scoped CRUD at /api/projects. Project is the PARENT object of the
// workflow — every drawing, room, measurement, export, building and asset rolls up to a
// Project. Self-contained router (authenticate + resolveTenant + its own error handler).
mountProjects(app, { basePath: '/api/projects' });

// 3D Takeoff persistence: tenant-scoped takeoff document under each project at
// /api/projects/:id/{takeoff,drawings,rooms,materials,scene}. Mounted AFTER the Project
// module on the same base path — its routes are all /:id/<sub>, so they never collide with
// the Project router's bare /:id. Blueprint images are stored on the volume and served by
// the Files module below.
mountTakeoff(app, { basePath: '/api/projects' });

// Tenant-scoped binary file serving (blueprint page images): /api/files/:key. Accepts the
// access token via header OR ?token= so the browser can load images via <img src>.
mountFiles(app, { basePath: '/api/files' });

// Building Management module: tenant-scoped CRUD at /api/buildings. The router is
// self-contained (authenticate + resolveTenant + its own error handler).
mountBuildings(app, { basePath: '/api/buildings' });

// Asset Management module: tenant-scoped, project-based CRUD at /api/assets, plus asset
// lifecycle events at /api/assets/:id/events. Self-contained router (see docs/ASSET_MANAGEMENT.md).
mountAssets(app, { basePath: '/api/assets' });

// Asset lookups (Sprint 2, Task 12): configurable Category / Type / Condition / Manufacturer
// CRUD at /api/asset-lookups/:kind — the tenant-managed reference data behind the asset form.
mountAssetLookups(app, { basePath: '/api/asset-lookups' });

// Assessment Management module: tenant-scoped, building-scoped assessments at /api/assessments,
// with reports, measurements and long-term comparison (see docs/ASSESSMENT_MANAGEMENT.md).
mountAssessments(app, { basePath: '/api/assessments' });

// Reserve Fund Planning module: tenant-scoped, building-scoped funding plans at
// /api/reserve-funds, with items, asset-driven generation and year-by-year forecasting
// (see docs/RESERVE_FUND_MODULE.md).
mountReserveFunds(app, { basePath: '/api/reserve-funds' });

// Global Search module: tenant-scoped, read-only cross-entity search at /api/search?q=.
// One round-trip covers projects, drawings, buildings, assets and assessments (grouped
// results power the Ctrl+K header search). Self-contained router.
mountSearch(app, { basePath: '/api/search' });

// AI subsystem: the blueprint-understanding pipeline at /api/ai — OCR, legend detection,
// per-project Knowledge, AI understanding, boundary proposal, space classification onto the
// shared building ontology, and the review workflow in which NOTHING becomes a measurement until
// a person approves it. Provider-agnostic (OpenAI | Claude | Gemini | Azure | Local behind one
// interface), configured per company in Settings → AI Configuration with the key encrypted at
// rest. There is NO mock provider: with nothing connected the subsystem reports
// `configured: false` and refuses to analyse, rather than fabricating a result.
// See docs/AI_SUBSYSTEM.md.
//
// This REPLACES the previous /api/analyze-scale, /api/measurement-help, /api/detect-features and
// /api/detect-rooms endpoints. Those were unauthenticated and untenanted — any caller on the
// internet could POST an image and spend the account's OpenAI credit — and they hardcoded both
// the prompts and the model names. Every capability they had now lives behind auth + tenancy in
// the module below.
mountAi(app, { basePath: '/api/ai' });

// SCOUT / Knowledge: the platform's CENTRAL KNOWLEDGE REPOSITORY at /api/knowledge.
//
//     Knowledge Sources → SCOUT → Knowledge Repository → Takeoff → JANUS → Assessments →
//     Reserve Funds → Reports
//
// One repository, many readers. Manuals, specifications, building codes, inspection reports,
// asset libraries, previous projects and (later) external APIs are ingested once, chunked, and
// retrieved by any module that needs them — Takeoff queries it today, JANUS will query the same
// service, and neither owns a copy. Retrieval is Postgres full-text and needs no AI provider;
// SCOUT's synthesis step uses whichever provider the company connected, and says so plainly when
// none is. See docs/KNOWLEDGE_SCOUT.md.
mountKnowledge(app, { basePath: '/api/knowledge' });

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Blueprint Measurement API is running' });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: err.message,
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Blueprint Measurement API running on http://localhost:${PORT}`);
  console.log(`📊 Health check: http://localhost:${PORT}/api/health`);

  // Report the AI subsystem's state at boot.
  //
  // This reads only the ENVIRONMENT — a company that connected a provider in Settings →
  // AI Configuration is resolved per request, and its key is not (and must not be) readable here.
  // So the line below is about the server's own fallback configuration, and says which.
  const ai = describeAiConfig();
  console.log(
    ai.configured
      ? `🤖 AI: ${ai.provider} (${ai.model}) from the environment · OCR=${ai.ocr.provider} → ${ai.ocr.resolved}`
      : '🤖 AI: no provider configured in the environment. Companies connect their own in ' +
          'Settings → AI Configuration; until one is connected, analyses are refused rather than mocked.'
  );
  if (!secretsAvailable()) {
    console.error(
      '⛔ AI: this server cannot store provider API keys — neither AI_CONFIG_ENCRYPTION_KEY nor ' +
        'JWT_SECRET is set. Settings → AI Configuration will refuse to save a key rather than ' +
        'write one in plaintext.'
    );
  } else if (!process.env.AI_CONFIG_ENCRYPTION_KEY) {
    console.warn(
      '⚠️  AI: AI_CONFIG_ENCRYPTION_KEY is not set, so stored provider keys are encrypted with a ' +
        'key DERIVED from JWT_SECRET. That is secure, but it couples the two: rotating JWT_SECRET ' +
        'would make stored keys unreadable (they are then reported as such, never silently wrong). ' +
        'Set AI_CONFIG_ENCRYPTION_KEY in production — openssl rand -base64 32.'
    );
  }

  // Report SMTP status at boot (non-blocking): confirms mail is ready, or warns loudly that
  // password-reset / invitation / notification emails will be logged instead of sent.
  emailService.verify().catch((err) => console.error('[email] verify error:', err));
});

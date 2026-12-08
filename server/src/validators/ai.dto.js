// ASC 3D Takeoff — AI subsystem DTOs (Zod).
//
// Same philosophy as the takeoff DTOs: validate the ENVELOPE and every cross-reference strictly
// (ids, regions, coordinate ranges, array caps) while letting the large geometry payloads pass
// through by shape rather than by exhaustive field. Generous caps guard against abuse without
// rejecting a legitimate large drawing.

import { z } from 'zod';
import { AI_PROVIDERS } from '../ai/ai.config.js';
import { knowledgeSchema } from '../ai/knowledge/knowledgeSchema.js';

// --- shared shapes ----------------------------------------------------------

const uuid = (label) => z.string().uuid(`${label} must be a valid UUID`);

// Every coordinate the AI subsystem exchanges is NORMALIZED to 0..1 of the page. Enforcing that
// here is what stops a client accidentally sending raster pixels and silently producing
// boundaries a thousand times too large.
const unitScalar = z.number().min(-0.5).max(1.5); // a small margin: a traced wall may sit just off-page
const normalizedPoint = z.object({ x: unitScalar, y: unitScalar });

const normalizedRect = z.object({
  x: unitScalar,
  y: unitScalar,
  width: z.number().min(0).max(2),
  height: z.number().min(0).max(2),
});

const imageDataUrl = z
  .string()
  .regex(/^data:image\/(png|jpe?g|webp);base64,/, 'Expected a base64 image data URL')
  .max(30_000_000, 'Image is too large');

// A PDF text-layer item, in PAGE PIXEL coordinates (the client normalizes nothing — the server
// does, from pageSize, so there is exactly one place that conversion can be wrong).
const textBlock = z.object({
  text: z.string().max(500),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

// A wall-candidate line segment, PAGE-normalized.
const segment = z.object({ a: normalizedPoint, b: normalizedPoint });

export const STAGES = ['ocr', 'legend', 'boundaries', 'ai', 'classify'];

// The measurement types detection can be tuned for (TASK 2). Mirrors the client's measurement
// modes exactly; the pipeline's profile table is keyed by these.
export const MEASUREMENT_MODES = ['area', 'length', 'volume', 'tile', 'paint', 'roofing'];

// --- routes -----------------------------------------------------------------

export const projectIdParamSchema = z.object({ projectId: uuid('Project id') });
export const proposalIdParamSchema = z.object({ id: uuid('Proposal id') });
export const runIdParamSchema = z.object({ id: uuid('Run id') });

export const analyzeSchema = z
  .object({
    projectId: uuid('Project id'),
    drawingId: uuid('Drawing id').nullish(),
    // The client-side page id (e.g. "page-1-1699999999"), so a re-analysis can retire the
    // previous run's stale suggestions for the SAME page and no other.
    pageClientId: z.string().max(128).nullish(),
    pageNumber: z.coerce.number().int().min(1).max(100_000).default(1),

    image: imageDataUrl,
    // Which part of the page `image` covers. Omitted → the image IS the whole page.
    imageRegion: normalizedRect.nullish(),
    pageSize: z.object({ width: z.number().positive(), height: z.number().positive() }).nullish(),

    textBlocks: z.array(textBlock).max(50_000).optional(),
    segments: z.array(segment).max(200_000).optional(),

    blueprintRegion: normalizedRect.nullish(),
    legendRegion: normalizedRect.nullish(),

    // Reference-based detection: one room the user saved (page-normalized polygon + its label).
    // When present, the pipeline detects the rooms SIMILAR to it rather than naming every space.
    reference: z
      .object({
        points: z.array(normalizedPoint).min(3).max(10_000),
        label: z.string().trim().max(255).optional().default(''),
      })
      .nullish(),

    stages: z.array(z.enum(STAGES)).min(1).optional(),

    // TASK 2 — the measurement type the user is working in. It tunes ONE pipeline (the prompt it
    // sends, the shapes it keeps, and whether an approved proposal becomes an area or a length),
    // it does not select a different one. Optional, defaulting to the historic behaviour, so a
    // client that predates measurement-aware detection keeps working unchanged.
    measurementMode: z.enum(MEASUREMENT_MODES).optional(),
  })
  .strict();

export const knowledgeUpdateSchema = knowledgeSchema;

export const knowledgeMarkdownSchema = z
  .object({ markdown: z.string().min(1).max(200_000) })
  .strict();

export const mergeLegendSchema = z
  .object({
    entries: z
      .array(
        z.object({
          abbreviation: z.string().trim().min(1).max(16),
          meaning: z.string().trim().min(1).max(200),
          buildingElementTypeCode: z.string().trim().max(64).nullish(),
          buildingElementSubtypeCode: z.string().trim().max(64).nullish(),
          confidence: z.coerce.number().min(0).max(1).default(0),
          location: normalizedRect.nullish(),
          pageNumber: z.coerce.number().int().min(0).nullish(),
        })
      )
      .min(1)
      .max(500),
    // TRUE only when the user pressed Approve in the Legend Editor. Suggestions land unapproved.
    approve: z.boolean().default(false),
  })
  .strict();

export const proposalListQuerySchema = z.object({
  drawingId: uuid('Drawing id').optional(),
  runId: uuid('Run id').optional(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED']).optional(),
});

export const runListQuerySchema = z.object({
  drawingId: uuid('Drawing id').optional(),
});

export const updateProposalSchema = z
  .object({
    label: z.string().trim().min(1).max(255).optional(),
    geometry: z
      .object({
        points: z.array(normalizedPoint).min(3).max(10_000),
        holes: z.array(z.array(normalizedPoint).min(3).max(10_000)).max(200).optional(),
      })
      .optional(),
    buildingElementTypeId: uuid('Building element type id').nullish(),
    buildingElementSubtypeId: uuid('Building element subtype id').nullish(),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Colour must be a 6-digit hex value')
      .nullish(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, { message: 'At least one field must be provided' });

export const reviewSchema = z
  .object({
    projectId: uuid('Project id'),
    proposalIds: z.array(uuid('Proposal id')).min(1).max(2000),
    action: z.enum(['approve', 'reject']),
    // Set only when the user has opened a LOW-confidence proposal and approved it individually.
    force: z.boolean().default(false),
  })
  .strict();

export const attachMeasurementsSchema = z
  .object({
    projectId: uuid('Project id'),
    links: z
      .array(
        z.object({
          proposalId: uuid('Proposal id'),
          measurementClientId: z.string().min(1).max(128),
        })
      )
      .min(1)
      .max(2000),
  })
  .strict();

export const learnSchema = z
  .object({
    projectId: uuid('Project id'),
    correction: z
      .object({
        proposalId: uuid('Proposal id').optional(),
        label: z.string().trim().min(1).max(255),
        buildingElementTypeId: uuid('Building element type id'),
        buildingElementSubtypeId: uuid('Building element subtype id').nullish(),
        meaning: z.string().trim().max(200).optional(),
      })
      .strict(),
  })
  .strict();

export const applySimilarSchema = z
  .object({
    projectId: uuid('Project id'),
    proposalIds: z.array(uuid('Proposal id')).min(1).max(2000),
    buildingElementTypeId: uuid('Building element type id'),
    buildingElementSubtypeId: uuid('Building element subtype id').nullish(),
  })
  .strict();

// --- Settings → AI Configuration --------------------------------------------
//
// The API key is the only field here that is a secret, and it is write-only: it can be SET, and
// it can be CLEARED, and it can never be read back. An omitted/empty `apiKey` means "leave the
// stored one alone", which is what lets an administrator change the model without re-typing a
// key they are (correctly) unable to see.

export const providerParamSchema = z.object({
  provider: z.enum(AI_PROVIDERS, {
    errorMap: () => ({ message: `provider must be one of: ${AI_PROVIDERS.join(', ')}` }),
  }),
});

export const aiConfigSaveSchema = z.object({
  label: z.string().trim().max(80).nullish(),
  apiKey: z.string().trim().max(500).optional(),
  // Explicit removal. Distinct from an empty apiKey, which means "don't touch it".
  clearApiKey: z.boolean().optional(),
  model: z.string().trim().max(120).nullish(),
  // 0 = deterministic. Above 2 is meaningless for every vendor here.
  temperature: z.coerce.number().min(0).max(2).nullish(),
  maxTokens: z.coerce.number().int().min(1).max(200_000).nullish(),
  baseUrl: z.string().trim().url('baseUrl must be a URL').max(500).nullish().or(z.literal('')),
  organization: z.string().trim().max(120).nullish(),
  endpoint: z.string().trim().url('endpoint must be a URL').max(500).nullish().or(z.literal('')),
  deployment: z.string().trim().max(120).nullish(),
  apiVersion: z.string().trim().max(40).nullish(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

// Test Connection may carry not-yet-saved values, so an administrator finds out a key is wrong
// BEFORE committing it.
export const aiConfigTestSchema = z.object({
  apiKey: z.string().trim().max(500).optional(),
  model: z.string().trim().max(120).optional(),
  baseUrl: z.string().trim().max(500).optional(),
  endpoint: z.string().trim().max(500).optional(),
  deployment: z.string().trim().max(120).optional(),
});

// --- AI Skills (TASK 3) ------------------------------------------------------
//
// A skill is a NAME and a body of MARKDOWN. There is deliberately no structure beyond that — no
// schema for what a definition may say, no vendor-specific fields — because the moment a skill
// has a format, it stops being provider-independent and starts being something to migrate.

export const skillIdParamSchema = z.object({ id: uuid('Skill id') });

export const aiSkillCreateSchema = z
  .object({
    name: z.string().trim().min(1, 'A skill needs a name').max(120),
    summary: z.string().trim().max(500).nullish(),
    content: z.string().trim().min(1, 'A skill needs a definition').max(50_000),
    enabled: z.boolean().optional(),
    sortOrder: z.coerce.number().int().min(0).max(10_000).optional(),
  })
  .strict();

// Every field optional: enabling/disabling a skill is a one-field PUT, and must not require the
// client to re-send the whole definition to do it.
export const aiSkillUpdateSchema = aiSkillCreateSchema
  .partial()
  .strict()
  .refine((d) => Object.keys(d).length > 0, { message: 'Nothing to update' });

export { AI_PROVIDERS };

export default {
  providerParamSchema,
  aiConfigSaveSchema,
  aiConfigTestSchema,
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
  STAGES,
};

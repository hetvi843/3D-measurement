// ASC 3D Takeoff — Knowledge / SCOUT DTOs (Zod).

import { z } from 'zod';
import { SOURCE_TYPES } from '../services/KnowledgeService.js';

const uuid = (label) => z.string().uuid(`${label} must be a valid UUID`);

export const sourceIdParamSchema = z.object({ id: uuid('Source id') });
export const documentIdParamSchema = z.object({ id: uuid('Document id') });

export const createSourceSchema = z.object({
  name: z.string().trim().min(1).max(200),
  type: z.enum(SOURCE_TYPES, {
    errorMap: () => ({ message: `type must be one of: ${SOURCE_TYPES.join(', ')}` }),
  }),
  description: z.string().trim().max(2000).nullish(),
  uri: z.string().trim().max(1000).nullish(),
  // Omitted → a COMPANY-wide source, visible to every project. That is the default on purpose:
  // a building code or a manufacturer manual is knowledge the whole company shares, and making
  // people re-upload it per project is exactly the duplication this repository exists to end.
  projectId: uuid('Project id').nullish(),
  config: z.record(z.string(), z.unknown()).nullish(),
  enabled: z.boolean().optional(),
});

export const updateSourceSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).nullish(),
  uri: z.string().trim().max(1000).nullish(),
  config: z.record(z.string(), z.unknown()).nullish(),
  enabled: z.boolean().optional(),
});

// A document arrives one of three ways: a FILE (`content`, a base64 data URL), typed TEXT
// (`text`, a note/pasted standard), or a `url` we fetch and read server-side. Exactly one.
export const ingestSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    // Capped BELOW the Express body limit (50 MB, see server.js), so an oversized document is
    // rejected with a message rather than by the body parser with a bare 413.
    content: z.string().max(45_000_000, 'That document is too large (the limit is about 33 MB).').optional(),
    text: z.string().max(5_000_000).optional(),
    url: z.string().trim().url('Enter a valid http(s) URL').max(2000).optional(),
    mime: z.string().trim().max(120).optional(),
    uri: z.string().trim().max(1000).nullish(),
    keepOriginal: z.boolean().optional(),
  })
  .refine(
    (value) => [value.content, value.text, value.url].filter(Boolean).length === 1,
    {
      message: 'Provide exactly one of `content` (a file), `text`, or `url`.',
      path: ['content'],
    }
  );

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1, 'A search needs a query').max(500),
  projectId: uuid('Project id').optional(),
  types: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((value) => (value === undefined ? undefined : [].concat(value))),
  sourceIds: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((value) => (value === undefined ? undefined : [].concat(value))),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const askSchema = z.object({
  question: z.string().trim().min(3, 'Ask a question').max(1000),
  projectId: uuid('Project id').nullish(),
  types: z.array(z.string()).max(20).optional(),
  sourceIds: z.array(uuid('Source id')).max(50).optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

export const listSourcesQuerySchema = z.object({
  projectId: uuid('Project id').optional(),
  type: z.enum(SOURCE_TYPES).optional(),
  // Show the archive (soft-deleted sources) instead of the live list.
  archived: z.coerce.boolean().optional(),
});

export const listDocumentsQuerySchema = z.object({
  sourceId: uuid('Source id').optional(),
  projectId: uuid('Project id').optional(),
});

export default {
  sourceIdParamSchema,
  documentIdParamSchema,
  createSourceSchema,
  updateSourceSchema,
  ingestSchema,
  searchQuerySchema,
  askSchema,
  listSourcesQuerySchema,
  listDocumentsQuerySchema,
};

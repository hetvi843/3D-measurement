// ASC 3D Takeoff — Takeoff persistence DTOs (Zod).
//
// The takeoff document is a large, free-form geometry tree produced by the canvas. We
// validate the ENVELOPE and the cross-reference fields strictly (ids, names, scopes) but
// allow the nested geometry/settings to pass through unchanged (`.passthrough()`), because
// that data evolves with the canvas and must round-trip byte-for-byte. Generous array caps
// guard against abuse without rejecting legitimate drawings.

import { z } from 'zod';

// Blueprint page categories. `roof` and `siteplan` were added in Sprint 2 (Task 7) — the
// client offered them but the server enum rejected the save, so those categories silently
// failed to persist. Stored as a plain String column (no DB enum), so no migration is needed.
export const PAGE_CATEGORIES = ['floor', 'elevation', 'roof', 'ceiling', 'siteplan', 'other'];
export const MEASUREMENT_SCOPES = ['floor', 'walls'];
export const OPENING_KINDS = ['window', 'door', 'paint', 'tile', 'product'];

// Route params.
export const projectIdParamSchema = z.object({
  id: z.string().uuid('Project id must be a valid UUID'),
});

// Optional ?drawingId= on the GET document route (per-drawing isolation). Absent/blank means
// "resolve the project's first drawing server-side".
export const takeoffQuerySchema = z.object({
  drawingId: z.string().uuid('Drawing id must be a valid UUID').optional(),
});
export const drawingParamSchema = z.object({
  id: z.string().uuid('Project id must be a valid UUID'),
  drawingId: z.string().uuid('Drawing id must be a valid UUID'),
});

// A data URL for an image (validated for shape + sane size; bytes saved to the volume).
const imageDataUrl = z
  .string()
  .regex(/^data:image\/(png|jpe?g|webp);base64,/, 'Expected a base64 image data URL')
  .max(30_000_000, 'Image is too large'); // ~22MB decoded

// --- Drawings & pages -------------------------------------------------------
// The ORIGINAL PDF, so a drawing's vector line work can be re-extracted later. Optional: an
// upload must still succeed when the source cannot be sent (an image import, an old client).
// Capped BELOW the Express body limit (50 MB, see server.js) so an oversized file is rejected with
// a message that says what is wrong, rather than by the body parser with a bare 413.
const pdfDataUrl = z
  .string()
  .regex(/^data:application\/pdf;base64,/, 'Expected a base64 PDF data URL')
  .max(45_000_000, 'That PDF is too large to store (the limit is about 33 MB).');

export const createDrawingSchema = z.object({
  name: z.string().trim().min(1).max(255).default('Untitled drawing'),
  originalFileName: z.string().trim().max(512).nullish(),
  // Original PDF size in bytes (display only). Capped at PG INTEGER max (~2.1GB).
  fileSize: z.coerce.number().int().min(0).max(2_147_483_647).nullish(),
  // Owning building (Company → Project → Building → Drawing). Optional — the server defaults
  // to the project's Main Building when omitted.
  buildingId: z.string().uuid('Building id must be a valid UUID').nullish(),
  sourceFile: pdfDataUrl.nullish(),
});


// Rename a drawing (the only mutable drawing field from the UI).
export const updateDrawingSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
  })
  .strict();

// The page's VECTOR data, extracted from the PDF client-side at upload time. Text blocks are in
// page PIXEL coordinates; segments are normalized 0..1 of the page. Both are what the AI
// pipeline reads instead of OCR-ing and edge-detecting a raster of the same information. Absent
// for a scanned drawing. The caps are generous — a large architectural sheet legitimately has
// tens of thousands of line segments — and the payload is stored on the volume, not in Postgres.
const pageVectors = z
  .object({
    textBlocks: z
      .array(
        z.object({
          text: z.string().max(500),
          x: z.number(),
          y: z.number(),
          width: z.number(),
          height: z.number(),
        })
      )
      .max(50_000)
      .default([]),
    segments: z
      .array(
        z.object({
          a: z.object({ x: z.number(), y: z.number() }),
          b: z.object({ x: z.number(), y: z.number() }),
        })
      )
      .max(200_000)
      .default([]),
  })
  .strict();

/**
 * Re-extract a drawing's vector data, page by page.
 *
 * The parse happens in the BROWSER (pdf.js), so what arrives here is the extracted result, not a
 * file to parse. Pages are matched by their client id, or failing that by page number — so this
 * works for a drawing uploaded by any version of the client, which is exactly the population that
 * needs it.
 */
export const reextractVectorsSchema = z
  .object({
    pages: z
      .array(
        z.object({
          clientId: z.string().trim().max(128).nullish(),
          pageNum: z.coerce.number().int().min(0).max(100_000).nullish(),
          vectors: pageVectors.nullish(),
        })
      )
      .max(500),
    // Keep the source on file while we are at it, so the user is never asked for it twice.
    sourceFile: pdfDataUrl.nullish(),
  })
  .strict();

export const addPageSchema = z
  .object({
    clientId: z.string().trim().min(1).max(128),
    pageNum: z.coerce.number().int().min(0).max(100_000),
    name: z.string().trim().max(255).nullish(),
    category: z.enum(PAGE_CATEGORIES).default('other'),
    width: z.coerce.number().int().min(0).max(1_000_000).nullish(),
    height: z.coerce.number().int().min(0).max(1_000_000).nullish(),
    fullImage: imageDataUrl.nullish(),
    thumbnail: imageDataUrl.nullish(),
    vectors: pageVectors.nullish(),
    calibration: z.record(z.string(), z.unknown()).nullish(),
  })
  .strict();

// --- Page metadata (category / name / calibration edits, no image bytes) ----
const pageMeta = z
  .object({
    clientId: z.string().trim().min(1).max(128),
    pageNum: z.coerce.number().int().min(0).max(100_000).optional(),
    name: z.string().trim().max(255).nullish(),
    category: z.enum(PAGE_CATEGORIES).optional(),
    calibration: z.record(z.string(), z.unknown()).nullish(),
  })
  .strict();

export const putPagesSchema = z.object({
  pages: z.array(pageMeta).max(100_000),
});

// --- Rooms (with nested measurements + wall elements) -----------------------
const point = z.object({ x: z.number(), y: z.number() }).passthrough();

const measurement = z
  .object({
    id: z.string().max(128).optional(),
    type: z.string().max(64).optional(),
    points: z.array(point).max(100_000).optional(),
  })
  .passthrough();

const wallElement = z
  .object({ id: z.string().max(128).optional() })
  .passthrough();

const room = z
  .object({
    id: z.string().min(1).max(128), // client id (preserved as clientId)
    name: z.string().trim().min(1).max(255),
    floorPageId: z.string().max(128).nullish(),
    elevationPageId: z.string().max(128).nullish(),
    floorArea: z.number().nullish(),
    wallArea: z.number().nullish(),
    wallHeight: z.number().nullish(),
    measurements: z
      .object({
        floor: z.array(measurement).max(100_000).optional(),
        walls: z.array(measurement).max(100_000).optional(),
      })
      .partial()
      .nullish(),
    wallPaints: z.array(wallElement).max(100_000).nullish(),
    wallTiles: z.array(wallElement).max(100_000).nullish(),
    wallWindows: z.array(wallElement).max(100_000).nullish(),
    wallProducts: z.array(wallElement).max(100_000).nullish(),
  })
  .passthrough();

// A drawing id every drawing-scoped write must carry (per-drawing isolation).
const drawingIdField = z.string().uuid('Drawing id must be a valid UUID');

export const putRoomsSchema = z.object({
  drawingId: drawingIdField,
  rooms: z.array(room).max(5000),
});

// --- Materials / products ---------------------------------------------------
const material = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(255),
    type: z.string().max(64).nullish(),
  })
  .passthrough();

export const putMaterialsSchema = z.object({
  drawingId: drawingIdField,
  materials: z.array(material).max(5000),
});

// --- Scene / UI state -------------------------------------------------------
const jsonObject = z.record(z.string(), z.unknown());
export const putSceneSchema = z
  .object({
    drawingId: drawingIdField,
    camera: jsonObject.nullish(),
    viewState: jsonObject.nullish(),
    renderSettings: jsonObject.nullish(),
    globalTileSettings: jsonObject.nullish(),
    boundaries: jsonObject.nullish(),
    data: jsonObject.nullish(),
  })
  .strict()
  .refine((d) => Object.keys(d).filter((k) => k !== 'drawingId').length > 0, {
    message: 'At least one scene field must be provided',
  });

export default {
  reextractVectorsSchema,
  projectIdParamSchema,
  takeoffQuerySchema,
  drawingParamSchema,
  createDrawingSchema,
  updateDrawingSchema,
  addPageSchema,
  putPagesSchema,
  putRoomsSchema,
  putMaterialsSchema,
  putSceneSchema,
  PAGE_CATEGORIES,
  MEASUREMENT_SCOPES,
  OPENING_KINDS,
};

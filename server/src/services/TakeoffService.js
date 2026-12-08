// ASC 3D Takeoff — TakeoffService.
//
// Business logic for the 3D Takeoff persistence layer. It owns the two transforms between
// the browser's free-form store shape and the relational rows:
//   • DECOMPOSE  client room → room row + measurement rows (by scope) + opening rows (by kind)
//   • RECONSTRUCT rows → the exact client room object (so a save/restore round-trips)
// `clientId` carries the browser id across the boundary so cross-references survive.
//
// Framework-agnostic (no req/res). Persistence is delegated to TakeoffRepository; binary
// images go to the storage volume via fileStorage.

import { randomUUID } from 'crypto';
import { takeoffRepository } from '../repositories/TakeoffRepository.js';
import { projectRepository } from '../repositories/ProjectRepository.js';
import { NotFoundError } from '../lib/AppError.js';
import { saveDataUrl, saveJson, removeKey } from '../lib/fileStorage.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export class TakeoffService {
  constructor(repo = takeoffRepository, projects = projectRepository) {
    this.repo = repo;
    this.projects = projects;
  }

  async #assertProject(context, projectId) {
    const project = await this.projects.getById(context, projectId);
    if (!project) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');
    return project;
  }

  /**
   * Takeoff document scoped to ONE drawing (per-drawing isolation). Returns the full drawing
   * list (for the switcher) but only the active drawing's pages / rooms / materials / scene.
   * The active drawing is `requestedDrawingId` when valid, else the project's first drawing.
   */
  async getDocument(context, projectId, requestedDrawingId = null) {
    await this.#assertProject(context, projectId);
    const { drawings, activeDrawingId, rooms, materials, scene, totals } =
      await this.repo.getDocument(context, projectId, requestedDrawingId);

    // Only the active drawing's pages belong to the workspace (isolation).
    const activeDrawing = drawings.find((d) => d.id === activeDrawingId);
    const pages = (activeDrawing?.pages || []).map(toApiPage);

    return {
      drawings: drawings.map(toApiDrawing),
      activeDrawingId,
      // Project-wide counts (across every drawing) for project-level stats.
      totals: totals ?? { drawings: drawings.length, pages: pages.length, rooms: rooms.length, roomsMeasured: 0 },
      pages,
      rooms: rooms.map(reconstructRoom),
      materials: materials.map(reconstructMaterial),
      scene: toApiScene(scene),
    };
  }

  /** Verify a drawing exists in the project/tenant; throws 404 otherwise. Returns its id. */
  async #assertDrawing(context, projectId, drawingId) {
    const drawing = await this.repo.getDrawing(context, projectId, drawingId);
    if (!drawing) throw new NotFoundError('Drawing not found', 'DRAWING_NOT_FOUND');
    return drawing.id;
  }

  async createDrawing(context, projectId, dto) {
    await this.#assertProject(context, projectId);
    // Resolve the owning building (Company → Project → Building → Drawing). Use the requested
    // building when it belongs to the project; otherwise default to the project's Main Building.
    let buildingId = null;
    if (dto.buildingId) {
      buildingId = await this.repo.getBuildingInProject(context, projectId, dto.buildingId);
      if (!buildingId) throw new NotFoundError('Building not found', 'BUILDING_NOT_FOUND');
    } else {
      buildingId = await this.repo.firstBuildingId(context, projectId);
    }
    // Keep the ORIGINAL PDF. It is the only thing that makes a drawing's vector line work
    // recoverable later — see reextractVectors(). Best-effort: a source we cannot store must not
    // fail the upload, it just means this drawing needs its source re-attached to get exact
    // geometry, which the UI can offer.
    let sourceFileKey = null;
    let sourceMime = null;
    if (dto.sourceFile) {
      try {
        const saved = await saveDataUrl(dto.sourceFile);
        sourceFileKey = saved.key;
        sourceMime = saved.mime;
      } catch {
        sourceFileKey = null;
      }
    }

    const drawing = await this.repo.createDrawing(context, projectId, {
      name: dto.name,
      originalFileName: dto.originalFileName ?? null,
      fileSize: dto.fileSize ?? null,
      sourceFileKey,
      sourceMime,
      buildingId,
    });
    return toApiDrawing(drawing);
  }

  /**
   * Re-extract a drawing's vector data (its text layer + wall line work), page by page.
   *
   * WHY THIS EXISTS. "No vector line work available for this page" had a cause nobody could act
   * on: vectors were extracted once, at upload, and the source PDF was thrown away. A drawing
   * uploaded before extraction existed — or by a client with the Form-XObject bug — was stuck
   * that way forever, and the only workaround was to delete the drawing and re-upload it, losing
   * every measurement on it.
   *
   * Now the extraction can be redone in place. The vectors are parsed CLIENT-side (pdf.js lives
   * in the browser), so what arrives here is the extracted data, matched to pages by their client
   * id or page number. Measurements, rooms and assets are untouched — only the geometry the AI
   * reads from is refreshed.
   */
  async reextractVectors(context, projectId, drawingId, dto) {
    const drawing = await this.repo.getDrawing(context, projectId, drawingId);
    if (!drawing) throw new NotFoundError('Drawing not found', 'DRAWING_NOT_FOUND');

    const pages = await this.repo.listPagesForVectors(context, projectId, drawingId);
    const byClientId = new Map(pages.map((p) => [p.clientId, p]));
    const byPageNum = new Map(pages.map((p) => [p.pageNum, p]));

    const updated = [];
    const skipped = [];

    for (const entry of dto.pages || []) {
      const page =
        (entry.clientId && byClientId.get(entry.clientId)) ||
        (entry.pageNum != null && byPageNum.get(entry.pageNum)) ||
        null;

      if (!page) {
        skipped.push({ pageNum: entry.pageNum ?? null, reason: 'no matching page in this drawing' });
        continue;
      }

      const vectors = entry.vectors;
      const hasContent = Boolean(vectors?.textBlocks?.length || vectors?.segments?.length);
      if (!hasContent) {
        // A genuinely raster page. Say so — do NOT write an empty blob, and do not pretend the
        // re-extraction found something it did not. The analysis will segment the image instead.
        skipped.push({ pageNum: page.pageNum, reason: 'this page is a raster — it has no vector content' });
        continue;
      }

      const saved = await saveJson(vectors);
      const result = await this.repo.setPageVectors(context, projectId, page.id, saved.key);
      if (!result) {
        await removeKey(saved.key);
        skipped.push({ pageNum: page.pageNum, reason: 'page disappeared during the update' });
        continue;
      }
      // The blob we just replaced is now unreferenced.
      await removeKey(result.previousKey);

      updated.push({
        pageNum: page.pageNum,
        segments: vectors.segments?.length ?? 0,
        textBlocks: vectors.textBlocks?.length ?? 0,
      });
    }

    // Store (or refresh) the source PDF, so this never has to be asked of the user twice.
    if (dto.sourceFile) {
      try {
        const saved = await saveDataUrl(dto.sourceFile);
        await this.repo.updateDrawing(context, projectId, drawingId, {
          sourceFileKey: saved.key,
          sourceMime: saved.mime,
        });
        await removeKey(drawing.sourceFileKey);
      } catch {
        /* the vectors are what matter; a source we cannot keep is not worth failing the request */
      }
    }

    return { drawingId, updated, skipped };
  }

  /** Rename a drawing. 404 if it does not exist in the tenant. */
  async updateDrawing(context, projectId, drawingId, dto) {
    const drawing = await this.repo.updateDrawing(context, projectId, drawingId, {
      name: dto.name,
    });
    if (!drawing) throw new NotFoundError('Drawing not found', 'DRAWING_NOT_FOUND');
    return toApiDrawing(drawing);
  }

  async addPage(context, projectId, drawingId, dto) {
    const drawing = await this.repo.getDrawing(context, projectId, drawingId);
    if (!drawing) throw new NotFoundError('Drawing not found', 'DRAWING_NOT_FOUND');

    // Persist the images (and the page's extracted vector data) to the volume first; keep the
    // keys so a DB failure can roll every one of them back.
    let fullImageKey = null;
    let thumbnailKey = null;
    let vectorsKey = null;
    try {
      if (dto.fullImage) fullImageKey = (await saveDataUrl(dto.fullImage)).key;
      if (dto.thumbnail) thumbnailKey = (await saveDataUrl(dto.thumbnail)).key;
      // Only store vectors when there is something to store — a scanned page has none, and an
      // empty blob would just be a file to clean up later.
      if (dto.vectors && (dto.vectors.textBlocks?.length || dto.vectors.segments?.length)) {
        vectorsKey = (await saveJson(dto.vectors)).key;
      }

      const page = await this.repo.addPage(context, projectId, drawingId, {
        clientId: dto.clientId,
        pageNum: dto.pageNum,
        name: dto.name ?? null,
        category: dto.category,
        width: dto.width ?? null,
        height: dto.height ?? null,
        fullImageKey,
        thumbnailKey,
        vectorsKey,
        calibration: dto.calibration ?? null,
      });
      return toApiPage(page);
    } catch (err) {
      // Roll back any orphaned files so a failed save doesn't leak bytes.
      await removeKey(fullImageKey);
      await removeKey(thumbnailKey);
      await removeKey(vectorsKey);
      throw err;
    }
  }

  // ARCHIVE, not delete: the drawing (and its page images, vectors and every measurement built on
  // it) is preserved and merely hidden. Files are deliberately NOT removed — a restore must bring
  // the drawing back exactly as it was.
  async deleteDrawing(context, projectId, drawingId) {
    const drawing = await this.repo.archiveDrawing(context, projectId, drawingId);
    if (drawing === null) throw new NotFoundError('Drawing not found', 'DRAWING_NOT_FOUND');
  }

  async restoreDrawing(context, projectId, drawingId) {
    const drawing = await this.repo.restoreDrawing(context, projectId, drawingId);
    if (drawing === null) throw new NotFoundError('Archived drawing not found', 'DRAWING_NOT_FOUND');
    return drawing;
  }

  async saveRooms(context, projectId, dto) {
    await this.#assertProject(context, projectId);
    const drawingId = await this.#assertDrawing(context, projectId, dto.drawingId);
    const entries = dto.rooms.map(decomposeRoom);
    await this.repo.replaceRooms(context, projectId, drawingId, entries);
    return { count: entries.length };
  }

  async savePages(context, projectId, dto) {
    await this.#assertProject(context, projectId);
    await this.repo.updatePagesMeta(context, projectId, dto.pages);
    return { count: dto.pages.length };
  }

  async saveMaterials(context, projectId, dto) {
    await this.#assertProject(context, projectId);
    const drawingId = await this.#assertDrawing(context, projectId, dto.drawingId);
    const rows = dto.materials.map(decomposeMaterial);
    await this.repo.replaceMaterials(context, projectId, drawingId, rows);
    return { count: rows.length };
  }

  async saveScene(context, projectId, dto) {
    await this.#assertProject(context, projectId);
    const drawingId = await this.#assertDrawing(context, projectId, dto.drawingId);
    // Only the provided sections are written; absent ones are left untouched.
    const data = {};
    for (const k of ['camera', 'viewState', 'renderSettings', 'globalTileSettings', 'boundaries', 'data']) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    const scene = await this.repo.upsertScene(context, projectId, drawingId, data);
    return toApiScene(scene);
  }
}

// --- decompose: client → rows ----------------------------------------------

function decomposeRoom(r) {
  const {
    id, name, floorPageId, elevationPageId, floorArea, wallArea, wallHeight,
    measurements, wallPaints, wallTiles, wallWindows, wallProducts,
    ...rest // tileSettings, calibration, and any other room props
  } = r;

  const room = {
    clientId: id,
    name,
    floorPageId: floorPageId || null,
    elevationPageId: elevationPageId || null,
    floorArea: num(floorArea),
    wallArea: num(wallArea),
    wallHeight: wallHeight == null ? null : Number(wallHeight),
    data: rest && Object.keys(rest).length ? rest : null,
  };

  const measurementRows = [];
  for (const m of measurements?.floor || []) measurementRows.push(toMeasurementRow(m, 'floor'));
  for (const m of measurements?.walls || []) measurementRows.push(toMeasurementRow(m, 'walls'));

  const openingRows = [];
  for (const el of wallPaints || []) openingRows.push(toOpeningRow(el, 'paint'));
  for (const el of wallTiles || []) openingRows.push(toOpeningRow(el, 'tile'));
  for (const el of wallWindows || []) openingRows.push(toOpeningRow(el, 'window'));
  for (const el of wallProducts || []) openingRows.push(toOpeningRow(el, 'product'));

  return { room, measurements: measurementRows, openings: openingRows };
}

function toMeasurementRow(m, scope) {
  const clientId = String(m.id ?? randomUUID());
  // Ensure the geometry always carries its id so reconstruction is exact.
  const geometry = m.id ? m : { ...m, id: clientId };
  return {
    clientId,
    scope,
    type: m.type || 'polygon',
    value: typeof m.value === 'number' ? m.value : null,
    unit: m.unit || null,
    geometry,
  };
}

function toOpeningRow(el, kind) {
  const clientId = String(el.id ?? randomUUID());
  const data = el.id ? el : { ...el, id: clientId };
  return { clientId, kind, data };
}

function decomposeMaterial(p) {
  const { id, name, type, ...rest } = p;
  return {
    clientId: id,
    name,
    type: type ?? null,
    data: rest && Object.keys(rest).length ? rest : null,
  };
}

// --- reconstruct: rows → client --------------------------------------------

function reconstructRoom(row) {
  const base = {
    ...(row.data || {}),
    id: row.clientId,
    name: row.name,
    floorPageId: row.floorPageId || '',
    elevationPageId: row.elevationPageId || '',
    floorArea: row.floorArea ?? 0,
    wallArea: row.wallArea ?? 0,
  };
  if (row.wallHeight != null) base.wallHeight = row.wallHeight;

  const floor = [];
  const walls = [];
  for (const m of row.measurements || []) {
    (m.scope === 'walls' ? walls : floor).push(m.geometry);
  }
  base.measurements = { floor, walls };

  const paints = [];
  const tiles = [];
  const windows = [];
  const products = [];
  for (const o of row.openings || []) {
    if (o.kind === 'paint') paints.push(o.data);
    else if (o.kind === 'tile') tiles.push(o.data);
    else if (o.kind === 'window') windows.push(o.data);
    else if (o.kind === 'product') products.push(o.data);
  }
  base.wallPaints = paints;
  base.wallTiles = tiles;
  base.wallWindows = windows;
  base.wallProducts = products;

  return base;
}

function reconstructMaterial(row) {
  return {
    ...(row.data || {}),
    id: row.clientId,
    name: row.name,
    ...(row.type != null ? { type: row.type } : {}),
  };
}

// --- API serializers --------------------------------------------------------

function toApiPage(p) {
  return {
    id: p.clientId,
    drawingId: p.drawingId,
    pageNum: p.pageNum,
    name: p.name,
    category: p.category,
    width: p.width,
    height: p.height,
    fullImageKey: p.fullImageKey,
    thumbnailKey: p.thumbnailKey,
    // The AI pipeline fetches this blob (via /api/files/:key) to get the page's real text and
    // line work. Null for a scanned page, which has neither.
    vectorsKey: p.vectorsKey ?? null,
    calibration: p.calibration ?? null,
  };
}

function toApiDrawing(d) {
  return {
    id: d.id,
    name: d.name,
    originalFileName: d.originalFileName ?? null,
    fileSize: d.fileSize ?? null,
    // Whether the ORIGINAL PDF is still on file. When it is not, this drawing's vector geometry
    // can never be recovered from the server alone — the UI offers "re-attach the source PDF",
    // which is the honest and only fix for a drawing uploaded before vectors were kept.
    hasSourceFile: Boolean(d.sourceFileKey),
    // The storage key for that original PDF. Exposed so the client can OPEN the real document
    // (Preview → lightbox) instead of enlarging a thumbnail — the file route below serves it,
    // scoped to this tenant exactly as it scopes page images. A key is not a credential: the
    // route still proves ownership before it sends a byte.
    sourceFileKey: d.sourceFileKey ?? null,
    sourceMime: d.sourceMime ?? null,
    pageCount: d.pageCount,
    // Owning building (Company → Project → Building → Drawing).
    buildingId: d.buildingId ?? null,
    building: d.building ? { id: d.building.id, name: d.building.name } : null,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    pages: (d.pages || []).map(toApiPage),
  };
}

function toApiScene(s) {
  if (!s) return null;
  return {
    drawingId: s.drawingId ?? null,
    camera: s.camera ?? null,
    viewState: s.viewState ?? null,
    renderSettings: s.renderSettings ?? null,
    globalTileSettings: s.globalTileSettings ?? null,
    boundaries: s.boundaries ?? null,
    data: s.data ?? null,
    updatedAt: s.updatedAt,
  };
}

export const takeoffService = new TakeoffService();
export default takeoffService;

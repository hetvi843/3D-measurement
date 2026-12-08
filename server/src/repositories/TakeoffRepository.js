// ASC 3D Takeoff — TakeoffRepository.
//
// Tenant-scoped persistence for the 3D Takeoff document (drawings, pages, rooms,
// measurements, openings, materials, scene). Like every repository here, all work runs
// through `scopedTransaction` so each statement is enforced by BOTH the app-layer
// companyId injection and Postgres RLS. companyId is therefore never written in the query
// bodies — it is stamped/injected automatically. Only the safe filter/create forms are
// used (never findUnique/update/delete/upsert, which tenantClient blocks).

import { scopedTransaction } from '../tenancy/withRlsContext.js';

export class TakeoffRepository {
  /**
   * Load the takeoff document for a project, scoped to ONE drawing (per-drawing isolation).
   *
   * The full `drawings` list is always returned (so the UI can offer a drawing switcher),
   * but rooms / materials / scene are only those of the effective drawing. The effective
   * drawing is `requestedDrawingId` when it belongs to the project, otherwise the project's
   * first (earliest) drawing, otherwise null (no drawings yet).
   *
   * `totals` are PROJECT-WIDE counts (across every drawing) so project-level UIs (e.g. the
   * project detail stats) stay accurate even though the returned rooms are one drawing's.
   *
   * @returns {Promise<{ drawings, activeDrawingId, rooms, materials, scene, totals }>}
   */
  getDocument(context, projectId, requestedDrawingId = null) {
    return scopedTransaction(context, async (db) => {
      const drawings = await db.takeoffDrawing.findMany({
        where: { projectId, deletedAt: null },
        include: {
          pages: { orderBy: { pageNum: 'asc' } },
          building: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'asc' },
      });

      // Project-wide totals (every drawing), independent of the active-drawing scoping.
      const [roomTotal, measuredTotal] = await Promise.all([
        db.takeoffRoom.count({ where: { projectId, deletedAt: null } }),
        db.takeoffRoom.count({
          where: { projectId, deletedAt: null, measurements: { some: {} } },
        }),
      ]);
      const pageTotal = drawings.reduce((n, d) => n + (d.pages?.length || 0), 0);
      const totals = {
        drawings: drawings.length,
        pages: pageTotal,
        rooms: roomTotal,
        roomsMeasured: measuredTotal,
      };

      const activeDrawingId =
        drawings.find((d) => d.id === requestedDrawingId)?.id ?? drawings[0]?.id ?? null;

      if (!activeDrawingId) {
        return { drawings, activeDrawingId: null, rooms: [], materials: [], scene: null, totals };
      }

      const [rooms, materials, scene] = await Promise.all([
        db.takeoffRoom.findMany({
          where: { projectId, drawingId: activeDrawingId, deletedAt: null },
          include: { measurements: true, openings: true },
          orderBy: { createdAt: 'asc' },
        }),
        db.takeoffMaterial.findMany({
          where: { projectId, drawingId: activeDrawingId },
          orderBy: { createdAt: 'asc' },
        }),
        db.takeoffScene.findFirst({ where: { projectId, drawingId: activeDrawingId } }),
      ]);
      return { drawings, activeDrawingId, rooms, materials, scene, totals };
    });
  }

  createDrawing(context, projectId, data) {
    return scopedTransaction(context, (db) =>
      db.takeoffDrawing.create({
        data: { projectId, ...data },
        include: { building: { select: { id: true, name: true } } },
      })
    );
  }

  getDrawing(context, projectId, drawingId) {
    return scopedTransaction(context, (db) =>
      db.takeoffDrawing.findFirst({ where: { id: drawingId, projectId, deletedAt: null } })
    );
  }

  /** The project's default (earliest, non-deleted) building id — the Main Building for legacy
   *  projects. Used to scope a new drawing to a building when none is supplied. */
  firstBuildingId(context, projectId) {
    return scopedTransaction(context, async (db) => {
      const b = await db.building.findFirst({
        where: { projectId, deletedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      return b?.id ?? null;
    });
  }

  /** Validate a building belongs to the project (and tenant); returns its id or null. */
  getBuildingInProject(context, projectId, buildingId) {
    return scopedTransaction(context, async (db) => {
      const b = await db.building.findFirst({
        where: { id: buildingId, projectId, deletedAt: null },
        select: { id: true },
      });
      return b?.id ?? null;
    });
  }

  /**
   * Update a drawing's mutable metadata (currently just `name`), scoped to the tenant.
   * Uses updateMany (so companyId can be injected) then re-reads with its pages. Returns
   * null if no in-tenant, non-deleted drawing matched.
   */
  updateDrawing(context, projectId, drawingId, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.takeoffDrawing.updateMany({
        where: { id: drawingId, projectId, deletedAt: null },
        data,
      });
      if (count === 0) return null;
      return db.takeoffDrawing.findFirst({
        where: { id: drawingId, projectId },
        include: { pages: { orderBy: { pageNum: 'asc' } } },
      });
    });
  }

  /** The drawing's pages, with just the columns the vector re-extraction pass needs. */
  listPagesForVectors(context, projectId, drawingId) {
    return scopedTransaction(context, (db) =>
      db.takeoffPage.findMany({
        where: { projectId, drawingId },
        orderBy: { pageNum: 'asc' },
        select: { id: true, clientId: true, pageNum: true, width: true, vectorsKey: true },
      })
    );
  }

  /**
   * Replace one page's extracted vector data.
   *
   * Returns the OLD key so the caller can delete the file it replaced — vectors are the largest
   * thing a page owns, and re-extracting a 40-sheet drawing set would otherwise leak forty blobs.
   */
  setPageVectors(context, projectId, pageId, vectorsKey) {
    return scopedTransaction(context, async (db) => {
      const existing = await db.takeoffPage.findFirst({
        where: { id: pageId, projectId },
        select: { vectorsKey: true },
      });
      if (!existing) return null;

      const { count } = await db.takeoffPage.updateMany({
        where: { id: pageId, projectId },
        data: { vectorsKey },
      });
      if (count === 0) return null;
      return { previousKey: existing.vectorsKey };
    });
  }

  /** Append a page to a drawing and bump the drawing's pageCount, atomically. */
  addPage(context, projectId, drawingId, data) {
    return scopedTransaction(context, async (db) => {
      const page = await db.takeoffPage.create({
        data: { projectId, drawingId, ...data },
      });
      await db.takeoffDrawing.updateMany({
        where: { id: drawingId, projectId },
        data: { pageCount: { increment: 1 } },
      });
      return page;
    });
  }

  /**
   * Delete a drawing (cascades to its pages). Returns the deleted pages' storage keys so
   * the service can remove the files from the volume. Returns null if no drawing matched.
   */
  /**
   * ARCHIVE a drawing (soft-delete). The client's rule is "don't ever delete it", so a drawing is
   * never physically removed and its page images / extracted vectors are NEVER deleted from the
   * volume — every measurement built on it stays intact and recoverable. Setting deletedAt hides it
   * from `listDrawings` (which already filters deletedAt: null); restore clears it.
   */
  archiveDrawing(context, projectId, drawingId) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.takeoffDrawing.updateMany({
        where: { id: drawingId, projectId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (count === 0) return null;
      return db.takeoffDrawing.findFirst({ where: { id: drawingId, projectId } });
    });
  }

  /** Restore an archived drawing (clear deletedAt). Returns it, or null if it was not archived. */
  restoreDrawing(context, projectId, drawingId) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.takeoffDrawing.updateMany({
        where: { id: drawingId, projectId, deletedAt: { not: null } },
        data: { deletedAt: null },
      });
      if (count === 0) return null;
      return db.takeoffDrawing.findFirst({ where: { id: drawingId, projectId } });
    });
  }

  /**
   * Replace ALL rooms (and their measurements + openings) for a project in one
   * transaction. The client diffs and only calls this when the rooms section changed; a
   * full replace keeps server and client perfectly in sync without per-entity bookkeeping.
   *
   * @param {Array<{ room: object, measurements: object[], openings: object[] }>} entries
   */
  replaceRooms(context, projectId, drawingId, entries) {
    return scopedTransaction(context, async (db) => {
      // Scoped to the drawing: only THIS drawing's rooms are replaced, so switching/saving one
      // drawing never destroys another drawing's work. Cascades remove child rows.
      await db.takeoffRoom.deleteMany({ where: { projectId, drawingId } });

      for (const { room, measurements, openings } of entries) {
        const created = await db.takeoffRoom.create({ data: { projectId, drawingId, ...room } });
        if (measurements.length) {
          await db.takeoffMeasurement.createMany({
            data: measurements.map((m) => ({ projectId, roomId: created.id, ...m })),
          });
        }
        if (openings.length) {
          await db.takeoffOpening.createMany({
            data: openings.map((o) => ({ projectId, roomId: created.id, ...o })),
          });
        }
      }
      return true;
    });
  }

  /** Update page metadata (category/name/calibration/pageNum) by clientId. Idempotent;
   *  pages that don't exist yet (still uploading) are simply skipped. */
  updatePagesMeta(context, projectId, pages) {
    return scopedTransaction(context, async (db) => {
      for (const p of pages) {
        const data = {};
        if (p.pageNum !== undefined) data.pageNum = p.pageNum;
        if (p.name !== undefined) data.name = p.name;
        if (p.category !== undefined) data.category = p.category;
        if (p.calibration !== undefined) data.calibration = p.calibration;
        if (Object.keys(data).length === 0) continue;
        await db.takeoffPage.updateMany({ where: { projectId, clientId: p.clientId }, data });
      }
      return true;
    });
  }

  /** Replace all materials for ONE drawing (per-drawing isolation). */
  replaceMaterials(context, projectId, drawingId, materials) {
    return scopedTransaction(context, async (db) => {
      await db.takeoffMaterial.deleteMany({ where: { projectId, drawingId } });
      if (materials.length) {
        await db.takeoffMaterial.createMany({
          data: materials.map((m) => ({ projectId, drawingId, ...m })),
        });
      }
      return true;
    });
  }

  /** Create-or-update the single scene row for ONE drawing (per-drawing isolation). */
  upsertScene(context, projectId, drawingId, data) {
    return scopedTransaction(context, async (db) => {
      const existing = await db.takeoffScene.findFirst({
        where: { projectId, drawingId },
        select: { id: true },
      });
      if (existing) {
        await db.takeoffScene.updateMany({ where: { projectId, drawingId }, data });
      } else {
        await db.takeoffScene.create({ data: { projectId, drawingId, ...data } });
      }
      return db.takeoffScene.findFirst({ where: { projectId, drawingId } });
    });
  }
}

export const takeoffRepository = new TakeoffRepository();
export default takeoffRepository;

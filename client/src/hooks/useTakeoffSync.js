// ASC 3D Takeoff — takeoff persistence/sync hook (per-drawing isolation + viewer persistence).
//
// Wraps the Zustand store with a server-backed save/restore layer so a takeoff survives
// refresh and "come back tomorrow". Everything is scoped to ONE drawing at a time — every
// drawing owns its own pages, rooms, measurements, materials and scene:
//   • HYDRATE  — on open (or drawing switch), GET the active drawing's takeoff and load it
//                into the store. The full drawings list comes back too (for the switcher).
//   • AUTOSAVE — subscribe to the store, debounce, and PUT only the sections that changed
//                (rooms / pages-meta / materials / scene) FOR THE ACTIVE DRAWING. Optimistic,
//                with retry/backoff and an exposed save status. Never saves until a load
//                succeeds, so a failed load can't clobber good server data.
//   • SWITCH   — switching drawings first FLUSHES the current drawing's pending save, then
//                hydrates the target, so switching never destroys existing work.
//
// The scene captures the whole viewer workspace (camera pose, camera mode, selected tool,
// active room, active material, active tab, viewer preferences, tile/boundary settings) so a
// refresh restores the workspace exactly where the user left off.
//
// The active drawing is remembered per project in localStorage, so a refresh reopens the
// same drawing.

import { useCallback, useEffect, useRef, useState } from 'react';
import useStore from '../store/useStore';
import { takeoffApi, takeoffFileUrl } from '../services/resources';
import { keepalivePut } from '../services/httpClient';
import { perfMark, perfLog } from '../utils/perf';
import { isBlockedByMissingDrawing } from '../utils/saveScope';

const DEBOUNCE_MS = 1500;
const MAX_BACKOFF_MS = 30_000;

const pointerKey = (projectId) => `takeoff:drawing:${projectId}`;
function readPointer(projectId) {
  try {
    return projectId ? window.localStorage.getItem(pointerKey(projectId)) : null;
  } catch {
    return null;
  }
}
function writePointer(projectId, drawingId) {
  try {
    if (!projectId) return;
    if (drawingId) window.localStorage.setItem(pointerKey(projectId), drawingId);
    else window.localStorage.removeItem(pointerKey(projectId));
  } catch {
    /* ignore storage failures (private mode, quota) */
  }
}

// Public helper: pre-set which drawing a project should open on (used by "Open" from the
// Drawing Manager so it lands on the clicked drawing, and honored by the hydrate below).
export function setActiveDrawingPointer(projectId, drawingId) {
  writePointer(projectId, drawingId);
}

// The mounted takeoff session's ordered flush, so an action that ENDS THE SESSION can persist
// pending work before the session dies. Logout is the case that needed it: `authService.logout`
// drops the in-memory access token in a `finally`, and the takeoff only flushed later, on
// unmount — by then every save is unauthenticated (401) and the refresh cookie is revoked too,
// so the last edits were lost with no retry possible. There is deliberately no new save path
// here: this hands back the SAME `flush` the drawing switch and in-app navigation already use.
let activeFlush = null;

/** Flush the open takeoff (if any) and wait for it. Safe to call when none is mounted. */
export async function flushActiveTakeoff() {
  if (!activeFlush) return;
  try {
    await activeFlush();
  } catch {
    /* best-effort: a failed flush must never block the action the user asked for */
  }
}

// --- section snapshots (what we persist, derived from store state) ----------
function pagesMetaFromState(s) {
  return (s.pdfPages || []).map((p) => ({
    clientId: p.id,
    pageNum: p.pageNum ?? 0,
    name: p.name ?? null,
    category: p.category || 'other',
    ...(p.calibration ? { calibration: p.calibration } : {}),
  }));
}

function sceneFromState(s) {
  return {
    camera: s.camera ?? null,
    globalTileSettings: s.globalTileSettings ?? null,
    boundaries: {
      blueprintBoundary: s.blueprintBoundary ?? null,
    },
    viewState: {
      activeRoomId: s.activeRoomId ?? null,
      activeProductId: s.activeProductId ?? null,
      measurementTool: s.measurementTool ?? null,
      measurementMode: s.measurementMode ?? 'area',
      areaUnit: s.areaUnit ?? 'm2',
      volumeHeight: s.volumeHeight ?? 2.7,
      paintSettings: s.paintSettings ?? null,
      roofingSettings: s.roofingSettings ?? null,
      // Shared measurement modifiers (Tasks 6/7). Absent on a scene saved before they existed,
      // which hydrates to the defaults — i.e. no adjustment, so an old drawing's figures are
      // bit-for-bit what they were.
      modifiers: s.modifiers ?? null,
      cameraMode: s.cameraMode ?? 'perspective',
      activeTab: s.activeTab ?? 'pages',
      viewerPrefs: s.viewerPrefs ?? {},
    },
  };
}

function sectionsFromState(s) {
  return {
    rooms: JSON.stringify(s.rooms || []),
    pages: JSON.stringify(pagesMetaFromState(s)),
    materials: JSON.stringify(s.products || []),
    scene: JSON.stringify(sceneFromState(s)),
  };
}

// Apply a fetched takeoff document into the store (drawing-scoped sections).
function hydrateStore(doc) {
  const store = useStore.getState();

  // Reset the whole workspace to clean defaults FIRST, so any field the incoming document
  // doesn't define (boundary, legend, mode, units, paint/roofing settings, …) starts fresh
  // instead of leaking the previously-open project's value (Task 13 — project isolation).
  store.resetWorkspace();

  const pages = (doc.pages || []).map((p) => ({
    id: p.id,
    pageNum: p.pageNum,
    name: p.name,
    category: p.category || 'other',
    width: p.width,
    height: p.height,
    fullImage: takeoffFileUrl(p.fullImageKey),
    thumbnail: takeoffFileUrl(p.thumbnailKey),
    fullImageKey: p.fullImageKey,
    thumbnailKey: p.thumbnailKey,
    // The page's persisted vector data (text layer + wall lines). AI Assist fetches this blob to
    // give the pipeline exact text and real geometry instead of OCR-ing a raster of both.
    vectorsKey: p.vectorsKey ?? null,
    ...(p.calibration ? { calibration: p.calibration } : {}),
  }));
  store.setPdfPages(pages);
  store.setRooms(doc.rooms || []);
  store.setProducts(doc.materials || []);

  const scene = doc.scene;
  if (scene) {
    if (scene.camera) store.setCamera(scene.camera);
    if (scene.globalTileSettings) store.setGlobalTileSettings(scene.globalTileSettings);
    const b = scene.boundaries || {};
    if (b.blueprintBoundary !== undefined) store.setBlueprintBoundary(b.blueprintBoundary);
    // Legacy scenes may carry a persisted `legendBoundary`; it is intentionally ignored — the
    // legend is no longer a drawable object (it is detected automatically on the server).
    const vs = scene.viewState || {};
    if (vs.activeRoomId !== undefined) store.setActiveRoomId(vs.activeRoomId);
    if (vs.activeProductId !== undefined) store.setActiveProductId(vs.activeProductId);
    // Restore only NON-transient tools. A drawing/mark tool (calibration, blueprintarea, …)
    // restored on reopen would drop the user mid-action into a half-drawn state — a stale-UI
    // bug (Task 14). Persistent navigation tools (select/move) are safe to restore.
    if (vs.measurementTool) {
      store.setMeasurementTool(vs.measurementTool === 'move' ? 'move' : 'select');
    }
    if (vs.measurementMode) store.setMeasurementMode(vs.measurementMode);
    if (vs.areaUnit) store.setAreaUnit(vs.areaUnit);
    if (vs.volumeHeight !== undefined && vs.volumeHeight !== null)
      store.setVolumeHeight(vs.volumeHeight);
    if (vs.paintSettings) store.setPaintSettings(vs.paintSettings);
    if (vs.roofingSettings) store.setRoofingSettings(vs.roofingSettings);
    if (vs.modifiers) store.setModifiers(vs.modifiers);
    if (vs.cameraMode) store.setCameraMode(vs.cameraMode);
    if (vs.activeTab) store.setActiveTab(vs.activeTab);
    if (vs.viewerPrefs) store.setViewerPrefs(vs.viewerPrefs);
  }
}

export function useTakeoffSync(projectId) {
  const [status, setStatus] = useState('idle'); // idle | loading | saving | saved | error
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [drawings, setDrawings] = useState([]);
  const [activeDrawingId, setActiveDrawingIdState] = useState(() => readPointer(projectId));

  const canSaveRef = useRef(false);
  const lastSavedRef = useRef({ rooms: null, pages: null, materials: null, scene: null });
  const timerRef = useRef(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const backoffRef = useRef(0);
  const savePromiseRef = useRef(null); // the in-flight save promise (so flush can await it)
  const drawingIdRef = useRef(activeDrawingId);
  drawingIdRef.current = activeDrawingId;

  // Keep the store's activeDrawingId mirrored so any component can read it.
  useEffect(() => {
    useStore.getState().setActiveDrawingId(activeDrawingId);
  }, [activeDrawingId]);

  // ---- Save engine (scoped to the active drawing) --------------------------
  // Single-flight: at most one save runs at a time. While one is in flight, a new trigger sets
  // `pendingRef` so exactly one follow-up save runs afterwards — never a pile-up of concurrent
  // writes. Every write is a FULL, internally-consistent snapshot (the server does a
  // transactional full-replace per section), so even if two saves ever overlapped the result is
  // always one coherent snapshot — a partial/corrupt mix is impossible by construction.
  const runSave = useCallback(async () => {
    const drawingId = drawingIdRef.current;
    if (!projectId || !canSaveRef.current) return;
    if (savingRef.current) {
      pendingRef.current = true;
      return savePromiseRef.current; // let callers (flush) await the in-flight save
    }

    const s = useStore.getState();
    const sections = sectionsFromState(s);
    const changed = Object.keys(sections).filter((k) => sections[k] !== lastSavedRef.current[k]);
    if (changed.length === 0) {
      setStatus('saved');
      return;
    }

    savingRef.current = true;
    setStatus('saving');
    // Advance the "last saved" baseline PER SECTION, and only for sections we actually
    // persisted. Previously the baseline was replaced wholesale on success — so when a
    // section was SKIPPED (e.g. rooms/materials/scene need a drawingId and it was momentarily
    // absent) that section was marked "saved" without ever being written, permanently losing
    // those changes until the next unrelated edit. Starting from the prior baseline and only
    // updating the sections we wrote keeps skipped/failed sections dirty so they retry.
    const saved = { ...lastSavedRef.current };
    const work = (async () => {
      try {
        // Pages can be saved without a drawing context (keyed by clientId); the rest need one.
        if (changed.includes('pages')) {
          const pages = pagesMetaFromState(s);
          if (pages.length) await takeoffApi.savePages(projectId, pages);
          // An empty pages section has nothing to persist — treat it as reconciled either way.
          saved.pages = sections.pages;
        }
        if (drawingId) {
          if (changed.includes('rooms')) {
            await takeoffApi.saveRooms(projectId, drawingId, s.rooms || []);
            saved.rooms = sections.rooms;
          }
          if (changed.includes('materials')) {
            await takeoffApi.saveMaterials(projectId, drawingId, s.products || []);
            saved.materials = sections.materials;
          }
          if (changed.includes('scene')) {
            await takeoffApi.saveScene(projectId, drawingId, sceneFromState(s));
            saved.scene = sections.scene;
          }
        }

        lastSavedRef.current = saved;
        backoffRef.current = 0;
        // If a drawing-scoped section was skipped for lack of a drawingId it is still dirty;
        // reschedule so it isn't silently dropped (it will save once a drawing is available).
        const stillDirty = Object.keys(sections).filter((k) => sections[k] !== saved[k]);
        if (!stillDirty.length) {
          setStatus('saved');
        } else if (drawingIdRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = setTimeout(runSave, DEBOUNCE_MS);
          setStatus('saving');
        } else {
          // Dirty work with no drawing to write it to. This used to report `idle`, which the
          // indicator renders as NOTHING — so a whole session of measuring on a blueprint whose
          // upload had failed looked exactly like a session that was saving normally.
          setStatus(isBlockedByMissingDrawing(drawingIdRef.current, stillDirty) ? 'error' : 'idle');
        }
      } catch {
        // Don't advance lastSaved — the change stays "dirty" and will be retried.
        backoffRef.current = Math.min(MAX_BACKOFF_MS, backoffRef.current ? backoffRef.current * 2 : 2000);
        setStatus('error');
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(runSave, backoffRef.current);
      } finally {
        savingRef.current = false;
        if (pendingRef.current) {
          pendingRef.current = false;
          clearTimeout(timerRef.current);
          timerRef.current = setTimeout(runSave, DEBOUNCE_MS);
        }
      }
    })();
    savePromiseRef.current = work;
    await work;
  }, [projectId]);

  const schedule = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(runSave, DEBOUNCE_MS);
  }, [runSave]);

  // Flush pending changes immediately AND completely (used before switching drawings and on
  // in-app navigation away). Drains: wait for any in-flight save, then persist the newest state,
  // repeating until nothing is dirty. This guarantees the LAST write wins and is ordered — no
  // stale in-flight save can land after the newest — because we always await the current save
  // before dispatching the next. Bounded so a persistent error can't spin forever.
  const flush = useCallback(async () => {
    clearTimeout(timerRef.current);
    if (!canSaveRef.current) return;
    for (let i = 0; i < 5; i++) {
      if (savingRef.current && savePromiseRef.current) {
        try {
          await savePromiseRef.current;
        } catch {
          /* the in-flight save failed; fall through and retry the newest state below */
        }
      }
      const cur = sectionsFromState(useStore.getState());
      const dirty = Object.keys(cur).some((k) => cur[k] !== lastSavedRef.current[k]);
      if (!dirty) break;
      await runSave();
    }
  }, [runSave]);

  // Unload-safe "save on exit" (refresh / tab close / browser close). A normal axios request is
  // cancelled when the page goes away, so the final flush goes out via `keepalivePut` (fetch
  // keepalive) which survives unload. Only DIRTY sections are sent (diff vs the last-saved
  // baseline) and the baseline is advanced optimistically, so firing this from BOTH
  // visibilitychange and pagehide never double-sends the same section. Each section is a full
  // snapshot and the server replace is idempotent, so a delivered duplicate (or a retry) can
  // never corrupt state — it just rewrites the same rows.
  const persistOnExit = useCallback(() => {
    if (!projectId || !canSaveRef.current) return;
    const drawingId = drawingIdRef.current;
    const s = useStore.getState();
    const sections = sectionsFromState(s);
    const changed = Object.keys(sections).filter((k) => sections[k] !== lastSavedRef.current[k]);
    if (changed.length === 0) return;
    clearTimeout(timerRef.current); // stop the debounce — we're leaving
    const advanced = { ...lastSavedRef.current };
    if (changed.includes('pages')) {
      const pages = pagesMetaFromState(s);
      if (pages.length) keepalivePut(`/projects/${projectId}/pages`, { pages });
      advanced.pages = sections.pages;
    }
    if (drawingId) {
      if (changed.includes('rooms')) {
        keepalivePut(`/projects/${projectId}/rooms`, { drawingId, rooms: s.rooms || [] });
        advanced.rooms = sections.rooms;
      }
      if (changed.includes('materials')) {
        keepalivePut(`/projects/${projectId}/materials`, { drawingId, materials: s.products || [] });
        advanced.materials = sections.materials;
      }
      if (changed.includes('scene')) {
        keepalivePut(`/projects/${projectId}/scene`, { drawingId, ...sceneFromState(s) });
        advanced.scene = sections.scene;
      }
    }
    lastSavedRef.current = advanced;
    // Same honesty rule as runSave: sections that had nowhere to go were not saved.
    setStatus(isBlockedByMissingDrawing(drawingId, changed) ? 'error' : 'saved');
  }, [projectId]);

  // Register the exit-persistence listeners. visibilitychange(hidden) + pagehide cover
  // refresh / tab close / browser close / tab switch (they fire while the page can still send);
  // the effect cleanup covers in-app navigation away (component unmount) with the ordered axios
  // flush, since there the app stays alive and the request completes normally.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') persistOnExit();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', persistOnExit);
    // Same lifetime as the exit listeners: while this takeoff is mounted, a session-ending
    // action (logout) can reach its flush. Cleared on unmount so it can never fire against a
    // torn-down session.
    activeFlush = flush;
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', persistOnExit);
      if (activeFlush === flush) activeFlush = null;
      flush();
    };
  }, [persistOnExit, flush]);

  // ---- Hydrate on open / project / drawing change --------------------------
  useEffect(() => {
    // DISARM FIRST — before the no-project early return.
    //
    // Autosave must only ever be armed while a hydrated project is open. That invariant held
    // everywhere except here: the early return below used to skip the disarm, so losing the
    // project left autosave ARMED over an EMPTY store. `clearProject()` (Landing → "Switch to
    // a different project") empties `rooms` and nulls `projectId` in one `set()`, and Zustand
    // notifies subscribers synchronously during it — so the autosave subscription scheduled a
    // save while still closing over the PREVIOUS projectId/drawingId. 1.5s later that timer
    // PUT the emptied workspace to the drawing the user had just been working on, and
    // `replaceRooms` deletes the drawing's rooms before inserting the payload — so an empty
    // rooms array deleted every room and measurement for that drawing, cascade included.
    // Hours of correctly-saved work, erased by walking away from the project.
    canSaveRef.current = false;
    if (!projectId) return undefined;
    let cancelled = false;
    setLoadError(null);
    setStatus('loading');

    // Prefer the in-session drawing; otherwise fall back to the project's remembered pointer
    // (activeDrawingId may have been initialized before projectId was known — e.g. a deep
    // link or a refresh — so read the pointer fresh here to open the correct drawing).
    const preferred = drawingIdRef.current || readPointer(projectId);
    if (preferred && preferred !== drawingIdRef.current) drawingIdRef.current = preferred;

    const endGet = perfMark('takeoffApi.get (hydrate)');
    takeoffApi
      .get(projectId, preferred)
      .then((doc) => {
        endGet(
          `${(doc.drawings || []).length} drawings, ${(doc.rooms || []).length} rooms, ${(doc.pages || []).length} pages`
        );
        if (cancelled) return;

        const endHydrate = perfMark('hydrateStore');
        setDrawings(doc.drawings || []);

        // Adopt the server-resolved active drawing (handles a stale/empty pointer).
        const resolved = doc.activeDrawingId ?? null;
        if (resolved !== drawingIdRef.current) {
          drawingIdRef.current = resolved;
          setActiveDrawingIdState(resolved);
        }
        writePointer(projectId, resolved);

        hydrateStore(doc);

        // Seed the baseline so we never re-save exactly what we just loaded.
        lastSavedRef.current = sectionsFromState(useStore.getState());
        canSaveRef.current = true;
        setLoaded(true);
        setStatus('saved');
        endHydrate();
        perfLog('takeoff ready (store hydrated → first render can proceed)');
      })
      .catch((err) => {
        if (cancelled) return;
        // Leave autosave DISABLED so we can't overwrite server data after a failed load.
        canSaveRef.current = false;
        setLoadError(err);
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
    // activeDrawingId in deps: switching drawings re-hydrates the target drawing.
  }, [projectId, activeDrawingId, reloadKey]);

  // ---- Subscribe to store changes (debounced autosave) ---------------------
  useEffect(() => {
    const unsubscribe = useStore.subscribe(() => {
      if (canSaveRef.current) schedule();
    });
    return () => {
      unsubscribe();
      clearTimeout(timerRef.current);
    };
  }, [schedule]);

  // ---- Switch the active drawing (flush current work first) ----------------
  const switchDrawing = useCallback(
    async (nextDrawingId) => {
      if (!nextDrawingId || nextDrawingId === drawingIdRef.current) return;
      await flush(); // persist the current drawing before swapping
      canSaveRef.current = false; // block autosave until the target is hydrated
      useStore.getState().resetWorkspace();
      writePointer(projectId, nextDrawingId);
      drawingIdRef.current = nextDrawingId;
      setActiveDrawingIdState(nextDrawingId); // triggers the hydrate effect
    },
    [flush, projectId]
  );

  // ---- Explicit drawing upload (binary images) -----------------------------
  // ATOMICITY: a drawing is created first, then its pages are uploaded one by one. If any page
  // upload fails (network / oversized image / interruption) we ROLL BACK by deleting the
  // just-created drawing — otherwise it is left orphaned with zero (or partial) pages, which
  // can never render and dead-ends the open flow (root cause of "the drawing won't open"). A
  // drawing that ends up with no pages is likewise treated as a failed upload and rolled back.
  const uploadDrawing = useCallback(
    async (name, pages, fileSize = null, sourceFile = null) => {
      if (!projectId) return null;
      setStatus('saving');
      let drawing = null;
      try {
        drawing = await takeoffApi.createDrawing(projectId, {
          name: name || 'Drawing',
          originalFileName: name || null,
          fileSize: fileSize ?? null,
          // KEEP THE ORIGINAL PDF. Extracting vectors once at upload and then discarding the
          // source is what made "this page has no vector line work" a permanent condition for
          // every drawing already in the system — there was nothing left on the server to re-read.
          // With the source on file the extraction can always be redone, in place, without
          // touching a measurement. Null when several PDFs were merged into one drawing (there is
          // then no single source), and the Drawing Manager offers to attach one.
          sourceFile: sourceFile ? await fileToDataUrl(sourceFile) : null,
        });
        let uploaded = 0;
        for (const p of pages) {
          await takeoffApi.addPage(projectId, drawing.id, {
            clientId: p.id,
            pageNum: p.pageNum ?? 0,
            name: p.name ?? null,
            category: p.category || 'other',
            width: p.width ?? null,
            height: p.height ?? null,
            fullImage: p.fullImage,
            thumbnail: p.thumbnail,
            // The page's extracted text layer + line work (attached by the caller while it still
            // held the PDF). Persisted with the page so AI Assist can trace real boundaries on
            // this drawing in any later session, not just the one that uploaded it.
            vectors: p.vectors ?? null,
          });
          uploaded += 1;
        }
        if (uploaded === 0) {
          throw new Error('No pages were uploaded for this drawing');
        }
        setDrawings((list) => [...list, drawing]);
        // Adopt the freshly-uploaded drawing as the active workspace. The caller already put
        // these pages in the store, so we DON'T reset it (that would flash the UI back to the
        // landing screen). Changing activeDrawingId re-hydrates and reconciles from the server.
        canSaveRef.current = false;
        writePointer(projectId, drawing.id);
        drawingIdRef.current = drawing.id;
        setActiveDrawingIdState(drawing.id);
        setStatus('saved');
        return drawing;
      } catch (err) {
        // Roll back the orphaned drawing so a failed upload never leaves an un-openable,
        // page-less drawing behind. Best-effort — a cleanup failure must not mask the real error.
        if (drawing?.id) {
          try {
            await takeoffApi.deleteDrawing(projectId, drawing.id);
          } catch {
            /* ignore cleanup failure */
          }
        }
        setStatus('error');
        throw err;
      }
    },
    [projectId]
  );

  const retry = useCallback(() => {
    clearTimeout(timerRef.current);
    if (canSaveRef.current) runSave();
    else setReloadKey((k) => k + 1); // load failed → retry the load instead
  }, [runSave]);

  return {
    status,
    loaded,
    loadError,
    retry,
    flush,
    uploadDrawing,
    drawings,
    activeDrawingId,
    switchDrawing,
  };
}

/** A File → the base64 data URL every binary already reaches this API as. */
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

export default useTakeoffSync;

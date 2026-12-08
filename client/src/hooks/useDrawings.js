// ASC 3D Takeoff — Drawing Management hook.
//
// Owns the per-project drawing list and the mutations the Drawing Manager UI needs:
//   • list      — GET the project's takeoff document and expose its `drawings`
//   • upload    — render + persist one or more PDFs (each PDF becomes one drawing), with a
//                 live per-file progress bar
//   • rename    — PUT the drawing name
//   • replace   — upload the new PDF first, then delete the old drawing (so a failure never
//                 loses the existing blueprint)
//   • remove    — DELETE the drawing (cascades to its pages + image files server-side)
//
// All persistence goes through takeoffApi (tenant-scoped, multi-tenant safe). This surface
// is independent of the takeoff Zustand store: managing drawings here never touches an open
// takeoff session — the next time the workspace opens, useTakeoffSync re-hydrates from the
// server, so saved state is always restored.

import { useCallback, useEffect, useRef, useState } from 'react';
import { takeoffApi } from '../services/resources';
import { uploadDrawingFile } from '../services/drawingUploader';

let uploadSeq = 0;

export function useDrawings(projectId) {
  const [drawings, setDrawings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [uploads, setUploads] = useState([]); // [{ id, name, progress, status, error }]
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const doc = await takeoffApi.get(projectId);
      if (mountedRef.current) setDrawings(doc.drawings || []);
    } catch (err) {
      if (mountedRef.current) setError(err);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const patchUpload = useCallback((id, patch) => {
    setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  }, []);

  // Track in-flight uploads by a signature so a double file-pick / drop can't enqueue the same
  // PDF twice (Task 1: prevent duplicate uploads).
  const inFlightRef = useRef(new Set());

  // Upload N PDFs sequentially; each file becomes its own drawing with a progress bar. Returns
  // the drawings that were successfully created (so callers can redirect to the new drawing).
  const uploadFiles = useCallback(
    async (fileList) => {
      const all = [...fileList].filter((f) => f && f.type === 'application/pdf');
      if (!all.length || !projectId) return [];

      // Drop duplicates: same name+size that is already uploading in this session.
      const files = [];
      for (const f of all) {
        const sig = `${f.name}::${f.size}`;
        if (inFlightRef.current.has(sig)) continue;
        inFlightRef.current.add(sig);
        files.push({ file: f, sig });
      }
      if (!files.length) return [];

      const entries = files.map(({ file, sig }) => ({
        id: `upload-${++uploadSeq}`,
        name: file.name || 'Drawing',
        progress: 0,
        status: 'uploading',
        stage: 'uploading',
        error: null,
        file,
        sig,
      }));
      setUploads((list) => [...list, ...entries.map(({ file, sig, ...e }) => e)]);

      const created = [];
      for (const entry of entries) {
        try {
          const drawing = await uploadDrawingFile(projectId, entry.file, (frac, stage) =>
            patchUpload(entry.id, { progress: frac, stage })
          );
          created.push(drawing);
          patchUpload(entry.id, { status: 'done', stage: 'done', progress: 1 });
          await reload();
          // Drop the finished row from the tray after a short beat.
          setTimeout(() => {
            if (mountedRef.current) setUploads((list) => list.filter((u) => u.id !== entry.id));
          }, 1200);
        } catch (err) {
          patchUpload(entry.id, {
            status: 'error',
            error: err?.response?.data?.error?.message || err?.message || 'Upload failed',
          });
        } finally {
          inFlightRef.current.delete(entry.sig);
        }
      }
      return created;
    },
    [projectId, patchUpload, reload]
  );

  const dismissUpload = useCallback((id) => {
    setUploads((list) => list.filter((u) => u.id !== id));
  }, []);

  const renameDrawing = useCallback(
    async (drawingId, name) => {
      const updated = await takeoffApi.updateDrawing(projectId, drawingId, { name });
      setDrawings((list) => list.map((d) => (d.id === drawingId ? { ...d, ...updated } : d)));
      return updated;
    },
    [projectId]
  );

  const removeDrawing = useCallback(
    async (drawingId) => {
      await takeoffApi.deleteDrawing(projectId, drawingId);
      setDrawings((list) => list.filter((d) => d.id !== drawingId));
    },
    [projectId]
  );

  // Replace = upload the new file FIRST, then delete the old drawing (keeps the old blueprint
  // intact if the new upload fails). Reports progress through a transient upload row.
  const replaceDrawing = useCallback(
    async (drawing, file) => {
      if (!file || file.type !== 'application/pdf' || !projectId) return;
      const id = `upload-${++uploadSeq}`;
      setUploads((list) => [
        ...list,
        { id, name: `Replacing ${drawing.name}`, progress: 0, status: 'uploading', stage: 'uploading', error: null },
      ]);
      try {
        await uploadDrawingFile(projectId, file, (frac, stage) =>
          patchUpload(id, { progress: frac, stage })
        );
        await takeoffApi.deleteDrawing(projectId, drawing.id);
        patchUpload(id, { status: 'done', progress: 1 });
        await reload();
        setTimeout(() => {
          if (mountedRef.current) setUploads((list) => list.filter((u) => u.id !== id));
        }, 1200);
      } catch (err) {
        patchUpload(id, {
          status: 'error',
          error: err?.response?.data?.error?.message || 'Replace failed',
        });
        throw err;
      }
    },
    [projectId, patchUpload, reload]
  );

  return {
    drawings,
    loading,
    error,
    uploads,
    reload,
    uploadFiles,
    dismissUpload,
    renameDrawing,
    removeDrawing,
    replaceDrawing,
  };
}

export default useDrawings;

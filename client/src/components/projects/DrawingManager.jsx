// ASC 3D Takeoff — Drawing Management.
//
// Per-project blueprint management surface (rendered on the Project detail page). Lets a
// user upload multiple blueprint PDFs, see each drawing's page count / size / upload date,
// and rename / replace / delete / open them. Pure management UI — it drives the takeoff
// drawing APIs through useDrawings and never touches an open takeoff session; opening a
// drawing launches the 3D Takeoff workspace, which restores all saved state for the project.

import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  FileText,
  UploadCloud,
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  Ruler,
  Loader2,
  AlertCircle,
  FileWarning,
  X,
} from 'lucide-react';
import LoadingState from '../ui/LoadingState';
import ErrorState from '../ui/ErrorState';
import ConfirmDialog from '../ui/ConfirmDialog';
import { useToast } from '../../context/ToastContext';
import { useDrawings } from '../../hooks/useDrawings';
import { UPLOAD_STAGES, reextractDrawingVectors } from '../../services/drawingUploader';

function formatBytes(bytes) {
  if (bytes == null) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** i;
  return `${val >= 10 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

// --- Rename modal -----------------------------------------------------------
function RenameDialog({ open, initialName, busy, onSubmit, onCancel }) {
  const [name, setName] = useState(initialName || '');
  React.useEffect(() => {
    if (open) setName(initialName || '');
  }, [open, initialName]);

  if (!open) return null;
  const trimmed = name.trim();

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-slate-900/50" onClick={() => !busy && onCancel?.()} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed && !busy) onSubmit(trimmed);
        }}
        className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
      >
        <h2 className="text-base font-semibold text-slate-900">Rename drawing</h2>
        <label htmlFor="drawing-name" className="mb-1.5 mt-4 block text-sm font-medium text-slate-700">
          Drawing name
        </label>
        <input
          id="drawing-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          maxLength={255}
          className="w-full rounded-md border border-input bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        />
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => onCancel?.()}
            disabled={busy}
            className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !trimmed}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </button>
        </div>
      </form>
    </div>
  );
}

// --- Upload progress tray ---------------------------------------------------
function UploadTray({ uploads, onDismiss }) {
  if (!uploads.length) return null;
  return (
    <div className="mb-4 space-y-2">
      {uploads.map((u) => (
        <div
          key={u.id}
          className="rounded-lg border border-slate-200 bg-white px-4 py-3 shadow-sm"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              {u.status === 'error' ? (
                <AlertCircle className="h-4 w-4 flex-shrink-0 text-red-500" />
              ) : (
                <Loader2
                  className={`h-4 w-4 flex-shrink-0 text-primary ${u.status === 'done' ? '' : 'animate-spin'}`}
                />
              )}
              <div className="min-w-0">
                <span className="block truncate text-sm font-medium text-slate-700">{u.name}</span>
                {u.status !== 'error' && u.status !== 'done' && (
                  <span className="block truncate text-xs text-slate-500">
                    {UPLOAD_STAGES[u.stage] || 'Uploading…'}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs tabular-nums text-slate-500">
                {u.status === 'error'
                  ? 'Failed'
                  : u.status === 'done'
                    ? 'Done'
                    : `${Math.round((u.progress || 0) * 100)}%`}
              </span>
              {(u.status === 'error' || u.status === 'done') && (
                <button
                  type="button"
                  onClick={() => onDismiss(u.id)}
                  className="text-slate-400 hover:text-slate-600"
                  aria-label="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          {u.status !== 'error' && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-primary transition-all duration-200"
                style={{ width: `${Math.round((u.progress || 0) * 100)}%` }}
              />
            </div>
          )}
          {u.status === 'error' && u.error && (
            <p className="mt-1.5 text-xs text-red-600">{u.error}</p>
          )}
        </div>
      ))}
    </div>
  );
}

// --- Single drawing row -----------------------------------------------------
function DrawingRow({ drawing, takeoffHref, canManage, onRename, onReplace, onDelete, onReattach, reattaching }) {
  const replaceInputRef = useRef(null);
  const sourceInputRef = useRef(null);

  return (
    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
          <FileText className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-900">{drawing.name}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {drawing.pageCount} {drawing.pageCount === 1 ? 'page' : 'pages'}
            <span className="mx-1.5 text-slate-300">·</span>
            {formatBytes(drawing.fileSize)}
            <span className="mx-1.5 text-slate-300">·</span>
            Uploaded {formatDate(drawing.createdAt)}
          </p>

          {/* THE REPAIR PATH for "no vector line work available".
              This drawing was uploaded before the platform kept the source PDF, so its vector
              geometry — the exact wall lines the AI traces rooms from — cannot be recovered from
              the server alone. It is not broken and nothing is lost: AI Assist falls back to
              segmenting the page image, which works but is less exact. Re-attaching the original
              PDF restores exact geometry, in place, without touching a single measurement. */}
          {canManage && drawing.hasSourceFile === false && (
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-amber-700">
              <FileWarning className="h-3.5 w-3.5 flex-shrink-0" />
              <span>No source PDF on file — AI Assist reads this drawing from its page images.</span>
              <button
                type="button"
                onClick={() => sourceInputRef.current?.click()}
                disabled={reattaching}
                className="font-medium underline underline-offset-2 hover:text-amber-900 disabled:opacity-60"
              >
                {reattaching ? 'Extracting…' : 'Re-attach the original PDF'}
              </button>
              <input
                ref={sourceInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) onReattach(drawing, file);
                }}
              />
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-shrink-0 items-center gap-2">
        <Link
          to={`${takeoffHref}&drawingId=${drawing.id}`}
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
        >
          <Ruler className="h-3.5 w-3.5" />
          Open
        </Link>
        {canManage && (
          <>
            <button
              type="button"
              onClick={() => onRename(drawing)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Pencil className="h-3.5 w-3.5" />
              Rename
            </button>
            <button
              type="button"
              onClick={() => replaceInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Replace
            </button>
            <input
              ref={replaceInputRef}
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ''; // allow re-selecting the same file
                if (file) onReplace(drawing, file);
              }}
            />
            <button
              type="button"
              onClick={() => onDelete(drawing)}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// --- Main -------------------------------------------------------------------
export default function DrawingManager({ projectId, canManage = false, onChange }) {
  const toast = useToast();
  const navigate = useNavigate();
  const {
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
  } = useDrawings(projectId);

  const fileInputRef = useRef(null);
  const [dragActive, setDragActive] = useState(false);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [reattaching, setReattaching] = useState(null); // drawing id

  /**
   * Re-attach a drawing's original PDF and re-extract its vector line work IN PLACE.
   *
   * This is the fix for the drawings that report "no vector line work available": they were
   * uploaded before the platform kept the source file, so there was nothing on the server left to
   * re-read. Nothing is replaced and nothing is deleted — the pages, rooms, measurements and
   * assets are all untouched. Only the geometry the AI reads from is refreshed.
   */
  const handleReattach = async (drawing, file) => {
    setReattaching(drawing.id);
    try {
      const pages = (drawing.pages ?? []).map((page) => ({
        id: page.clientId ?? page.id,
        pageNum: page.pageNum,
        width: page.width,
      }));

      const result = await reextractDrawingVectors(projectId, drawing.id, file, pages);

      if (result.updated.length === 0) {
        // Be precise about WHY nothing changed. A scanned PDF genuinely has no vector data, and
        // saying "done!" would be a lie the user would discover later, in the analysis.
        toast.error(
          result.skipped.some((s) => /raster/.test(s.reason))
            ? 'That PDF is a scan — it contains no vector line work. AI Assist will keep reading this drawing from its page images.'
            : 'No vector data could be extracted from that PDF. Check that it is the drawing this workspace was built from.'
        );
      } else {
        const segments = result.updated.reduce((total, page) => total + page.segments, 0);
        toast.success(
          `Vector geometry restored — ${segments.toLocaleString()} line segment(s) across ` +
            `${result.updated.length} page(s). AI Assist will now trace boundaries from the drawing itself.`
        );
      }
      notify();
    } catch (error) {
      toast.error(error?.response?.data?.error?.message || 'Could not read that PDF.');
    } finally {
      setReattaching(null);
    }
  };

  // Block new picks while an upload is running (Task 1: prevent duplicate uploads).
  const isUploading = uploads.some((u) => u.status === 'uploading');

  // Notify the parent (Project detail) so its stats refresh after a change.
  const notify = () => onChange?.();

  const handleFiles = async (fileList) => {
    const pdfs = [...fileList].filter((f) => f.type === 'application/pdf');
    if (!pdfs.length) {
      if (fileList.length) toast.error('Only PDF files are supported');
      return;
    }
    if (isUploading) {
      toast.error('An upload is already in progress. Please wait for it to finish.');
      return;
    }
    const created = await uploadFiles(pdfs);
    notify();
    if (created.length) {
      toast.success(
        created.length === 1
          ? 'Drawing uploaded'
          : `${created.length} drawings uploaded`
      );
      // Auto-open the newly uploaded drawing so the user lands in the workspace (Task 1).
      const target = created[created.length - 1];
      navigate(`/takeoff?projectId=${projectId}&drawingId=${target.id}`);
    } else if (pdfs.length) {
      toast.error('Upload did not complete. Please try again.');
    }
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (canManage && e.dataTransfer.files?.length) await handleFiles(e.dataTransfer.files);
  };

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') setDragActive(true);
    else if (e.type === 'dragleave') setDragActive(false);
  };

  const submitRename = async (name) => {
    setRenaming(true);
    try {
      await renameDrawing(renameTarget.id, name);
      toast.success('Drawing renamed');
      setRenameTarget(null);
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not rename the drawing');
    } finally {
      setRenaming(false);
    }
  };

  const handleReplace = async (drawing, file) => {
    try {
      await replaceDrawing(drawing, file);
      toast.success('Drawing replaced');
      notify();
    } catch {
      toast.error('Could not replace the drawing');
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await removeDrawing(deleteTarget.id);
      toast.success('Drawing deleted');
      setDeleteTarget(null);
      notify();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the drawing');
    } finally {
      setDeleting(false);
    }
  };

  const takeoffHref = `/takeoff?projectId=${projectId}`;
  const hasDrawings = drawings.length > 0;

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-semibold text-slate-900">Drawings</h2>
          {hasDrawings && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
              {drawings.length}
            </span>
          )}
        </div>
        {canManage && hasDrawings && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-60"
          >
            {isUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {isUploading ? 'Uploading…' : 'Upload PDFs'}
          </button>
        )}
      </div>

      <div className="p-5">
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = e.target.files;
            e.target.value = '';
            if (files?.length) handleFiles(files);
          }}
        />

        <UploadTray uploads={uploads} onDismiss={dismissUpload} />

        {loading ? (
          <LoadingState label="Loading drawings…" />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} title="Unable to load drawings" />
        ) : !hasDrawings ? (
          // Empty state — required copy: "Upload your first blueprint to begin."
          <div
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed py-14 text-center transition-colors ${
              dragActive
                ? 'border-primary bg-primary/5'
                : 'border-slate-300 bg-slate-50/50'
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-white text-primary shadow-sm">
              <UploadCloud className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Upload your first blueprint to begin.
              </p>
              <p className="mt-1 max-w-sm text-sm text-slate-500">
                Drag &amp; drop blueprint PDFs here, or select files to start measuring.
              </p>
            </div>
            {canManage ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-60"
              >
                {isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                {isUploading ? 'Uploading…' : 'Select PDF Files'}
              </button>
            ) : (
              <p className="mt-1 text-xs text-slate-400">
                You don’t have permission to upload drawings.
              </p>
            )}
          </div>
        ) : (
          <div
            onDragEnter={canManage ? handleDrag : undefined}
            onDragLeave={canManage ? handleDrag : undefined}
            onDragOver={canManage ? handleDrag : undefined}
            onDrop={canManage ? handleDrop : undefined}
            className={`overflow-hidden rounded-lg border ${
              dragActive ? 'border-primary ring-2 ring-primary/20' : 'border-slate-200'
            }`}
          >
            <div className="divide-y divide-slate-100">
              {drawings.map((drawing) => (
                <DrawingRow
                  key={drawing.id}
                  drawing={drawing}
                  takeoffHref={takeoffHref}
                  canManage={canManage}
                  onRename={setRenameTarget}
                  onReplace={handleReplace}
                  onDelete={setDeleteTarget}
                  onReattach={handleReattach}
                  reattaching={reattaching === drawing.id}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <RenameDialog
        open={Boolean(renameTarget)}
        initialName={renameTarget?.name}
        busy={renaming}
        onSubmit={submitRename}
        onCancel={() => !renaming && setRenameTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete drawing?"
        message={
          deleteTarget
            ? `“${deleteTarget.name}” and its ${deleteTarget.pageCount} page(s) will be removed. This can’t be undone.`
            : ''
        }
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </section>
  );
}

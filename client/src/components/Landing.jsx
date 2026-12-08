// ASC 3D Takeoff — project dashboard (Sprint 2, Task 9).
//
// This is the screen shown once a project is open (before/around the measuring workspace).
// It used to be a marketing landing page — fake metrics, fabricated project rows, promo
// sections. That read like a website, not software, and none of it was real. It is now a
// functional project dashboard: the project's own drawings, a way to continue working, an
// upload area, and real project information. Everything here is driven by actual data.

import React, { useCallback, useState } from 'react';
import {
  Upload,
  FileText,
  Plus,
  Building2,
  Lock,
  Layers,
  ArrowRight,
  Clock,
} from 'lucide-react';
import useStore from '../store/useStore';
import { pdfService } from '../services/pdfService';
import { extractTextLayer, extractWallSegments } from '../services/pdfVectorService';
import SaveStatus from './takeoff/SaveStatus';

// Read each page's embedded text + line work out of the PDF and hang it on the page object, so
// the upload can persist it. Best-effort: a scanned drawing has no vector content, and a failure
// here must degrade the AI's input, never block the upload.
async function attachPageVectors(file, pages) {
  try {
    const pdf = await pdfService.loadPDF(file);
    await Promise.all(
      pages.map(async (page) => {
        const [textBlocks, segments] = await Promise.all([
          extractTextLayer(pdf, page.pageNum, page.width),
          extractWallSegments(pdf, page.pageNum, page.width),
        ]);
        if (textBlocks.length || segments.length) page.vectors = { textBlocks, segments };
      })
    );
  } catch (error) {
    console.warn('[landing] vector extraction skipped:', error?.message);
  }
}

/**
 * What actually went wrong with an import, in the user's terms. Prefers the API's own message
 * (the DTOs explain their size caps); a 413 comes from the proxy with no body at all, so it is
 * named explicitly rather than shown as a bare status code.
 */
function importErrorMessage(error) {
  if (error?.response?.status === 413) {
    return 'The server rejected the upload as too large.';
  }
  return (
    error?.response?.data?.error?.message ||
    error?.message ||
    'The upload did not reach the server.'
  );
}

const Landing = ({
  onProjectStart,
  onUploadDrawing,
  saveStatus,
  onRetrySave,
  drawings = [],
  activeDrawingId = null,
  onOpenDrawing,
}) => {
  const { projectName, rooms, pdfPages, setPdfPages, clearProject } = useStore();
  const [loading, setLoading] = useState(false);
  const [uploadStage, setUploadStage] = useState('Processing PDFs…');
  const [dragActive, setDragActive] = useState(false);

  const handleDrop = useCallback(async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const files = [...e.dataTransfer.files].filter((file) => file.type === 'application/pdf');
    if (files.length > 0) await processPDFs(files);
  }, []);

  const handleDrag = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') setDragActive(true);
    else if (e.type === 'dragleave') setDragActive(false);
  }, []);

  const handleFileInput = async (e) => {
    const files = [...e.target.files];
    if (files.length > 0) await processPDFs(files);
  };

  const processPDFs = async (files) => {
    if (loading) return; // guard against a double drop / re-pick
    setLoading(true);
    setUploadStage('Uploading PDF…');
    try {
      const allPages = [];
      setUploadStage('Processing PDF…');
      for (const file of files) {
        const pages = await pdfService.extractAllPages(file);
        // Capture each page's vector data (its embedded text + line work) while we still hold
        // the original PDF. It is persisted with the page and is what lets AI Assist trace real
        // room boundaries later, with no OCR and no vision model. Best-effort: a scan has none.
        await attachPageVectors(file, pages);
        allPages.push(...pages);
      }

      // PERSIST FIRST, THEN OPEN THE WORKSPACE.
      //
      // These two steps used to run the other way round: the pages went into the store and
      // the workspace opened immediately, and a failed upload was only `console.error`ed.
      // That is how a rejected import came to look like a successful one — the blueprint was
      // on screen but had no drawing row, so every measurement drawn on it was skipped by
      // autosave (rooms/materials/scene are drawing-scoped) and disappeared on the next
      // refresh. Importing nothing and saying so is recoverable; a half-import that only
      // exists in the browser is not.
      if (onUploadDrawing) {
        setUploadStage('Creating Drawing…');
        const drawingName = files[0]?.name || 'Drawing';
        const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
        // The source PDF is kept so this drawing's vector line work can be re-extracted later
        // (a parser fix, a better engine). Only when there is exactly ONE file: several PDFs
        // merged into one drawing have no single source, and claiming one would be a lie the
        // re-extraction would then act on.
        await onUploadDrawing(drawingName, allPages, totalSize, files.length === 1 ? files[0] : null);
        setUploadStage('Preparing Workspace…');
      }

      // Saved. Show the pages now; the re-hydrate the upload triggered replaces them with the
      // server's copy (same ids, plus its storage keys) as soon as it lands.
      setPdfPages(allPages);
      onProjectStart();
    } catch (error) {
      console.error('Blueprint import failed:', error);
      alert(`Could not import this blueprint.\n\n${importErrorMessage(error)}\n\nNothing was imported, so no work has been lost — please try again.`);
    } finally {
      setLoading(false);
    }
  };

  const handleNewProject = () => {
    if (confirm('Switch to a different project? This clears the current takeoff session.')) {
      clearProject();
    }
  };

  const hasDrawings = drawings.length > 0;

  return (
    <div className="h-full overflow-auto bg-slate-50">
      <main className="mx-auto max-w-screen-xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Project header */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Building2 className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{projectName}</h1>
              <p className="text-sm text-slate-500">
                {drawings.length} {drawings.length === 1 ? 'drawing' : 'drawings'} ·{' '}
                {rooms.length} {rooms.length === 1 ? 'space' : 'spaces'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <SaveStatus status={saveStatus} onRetry={onRetrySave} />
            {hasDrawings && pdfPages.length > 0 && (
              <button
                onClick={() => onProjectStart()}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                Resume measuring
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={handleNewProject}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" />
              New project
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Left: existing drawings / continue working */}
          <div className="lg:col-span-2">
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Layers className="h-4 w-4 text-slate-500" />
                  Drawings
                </h2>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                  {drawings.length}
                </span>
              </div>

              {hasDrawings ? (
                <ul className="divide-y divide-slate-100">
                  {drawings.map((d) => (
                    <li key={d.id}>
                      <button
                        onClick={() => onOpenDrawing?.(d.id)}
                        className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-slate-50"
                      >
                        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
                          <FileText className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-slate-900">{d.name}</p>
                          <p className="text-xs text-slate-500">
                            {d.pageCount ? `${d.pageCount} page${d.pageCount === 1 ? '' : 's'}` : 'Drawing'}
                            {d.id === activeDrawingId ? ' · current' : ''}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 text-sm font-medium text-primary">
                          Open
                          <ArrowRight className="h-4 w-4" />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex flex-col items-center px-6 py-14 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
                    <Layers className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-medium text-slate-700">No drawings yet</p>
                  <p className="mt-1 max-w-sm text-sm text-slate-500">
                    Upload a blueprint PDF to start measuring. Drawings you add belong to this project.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Right: upload + project info */}
          <div className="space-y-6">
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Upload className="h-4 w-4 text-slate-500" />
                  Upload drawing
                </h2>
              </div>
              <div className="p-5">
                <div
                  className={`rounded-lg border-2 border-dashed transition-colors ${
                    dragActive
                      ? 'border-primary bg-primary/5'
                      : 'border-slate-300 bg-slate-50/60 hover:border-primary/50 hover:bg-slate-50'
                  }`}
                  onDragEnter={handleDrag}
                  onDragLeave={handleDrag}
                  onDragOver={handleDrag}
                  onDrop={handleDrop}
                >
                  {loading ? (
                    <div className="flex flex-col items-center px-6 py-12">
                      <div className="mb-4 h-10 w-10 animate-spin rounded-full border-b-2 border-primary"></div>
                      <p className="text-sm font-medium text-slate-700">{uploadStage}</p>
                      <p className="mt-1 text-xs text-muted-foreground">This can take a moment for large drawings.</p>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center px-6 py-10 text-center">
                      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-slate-200 bg-white shadow-sm">
                        <Upload className="h-6 w-6 text-primary" />
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900">Drag &amp; drop a blueprint</h3>
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        Floor plans, elevations, roof layouts, site plans.
                      </p>
                      <label className="mt-4 inline-flex cursor-pointer items-center rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90">
                        <FileText className="mr-2 h-4 w-4" />
                        Select PDF files
                        <input
                          type="file"
                          multiple
                          accept="application/pdf"
                          onChange={handleFileInput}
                          className="hidden"
                        />
                      </label>
                    </div>
                  )}
                </div>
                <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
                  <Lock className="h-3.5 w-3.5 text-slate-400" />
                  Files processed securely in-session · PDF only
                </p>
              </div>
            </div>

            {/* Project information */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Clock className="h-4 w-4 text-slate-500" />
                  Project information
                </h2>
              </div>
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="flex items-center justify-between px-5 py-3">
                  <dt className="text-slate-500">Project</dt>
                  <dd className="max-w-[60%] truncate font-medium text-slate-900">{projectName}</dd>
                </div>
                <div className="flex items-center justify-between px-5 py-3">
                  <dt className="text-slate-500">Drawings</dt>
                  <dd className="font-medium text-slate-900">{drawings.length}</dd>
                </div>
                <div className="flex items-center justify-between px-5 py-3">
                  <dt className="text-slate-500">Spaces measured</dt>
                  <dd className="font-medium text-slate-900">{rooms.length}</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

export default Landing;

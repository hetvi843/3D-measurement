// ASC 3D Takeoff — full-screen drawing preview (Tasks 9, 11, 12, 13).
//
// What this replaces: a ~200px thumbnail, stretched to fill a modal. The client called it
// unusable, and they were right — a thumbnail is 200px of data no matter how large you draw it,
// so enlarging one produces a blurred image of a blueprint nobody can read.
//
// So this does not enlarge anything. It OPENS THE ORIGINAL PDF:
//
//   • the drawing's uploaded source document, streamed from /api/files and rendered by pdf.js
//     at a resolution matched to the screen (and to how far the user has zoomed in);
//   • zoom in / out, mouse-wheel zoom about the cursor, drag to pan, fit-to-screen, actual size;
//   • pages are rendered ON DEMAND and cached, so a 60-page set costs one page of work;
//   • a rendered raster is reused across zoom steps until the zoom outgrows it, at which point
//     the page is re-rendered sharper — zoom stays instant, and never goes soft.
//
// The fallback matters as much as the main path. A drawing uploaded before source PDFs were kept
// has no original document; rather than falling back to the thumbnail (the very thing being
// fixed), it shows the stored FULL-RESOLUTION page image, and says why zoom is capped.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Scan,
  ChevronLeft,
  ChevronRight,
  Loader2,
  FileWarning,
} from 'lucide-react';
import { pdfService } from '../../services/pdfService';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
// A rendered raster is reused until the zoom moves a whole bucket, which keeps zooming instant
// instead of re-rasterising a large-format sheet on every wheel tick.
const ZOOM_BUCKET = 0.5;
// Ceiling on a single rendered page, in device pixels on its long edge. High enough that a
// blueprint stays legible at 4× zoom, bounded enough that a large sheet cannot exhaust memory.
const MAX_RENDER_EDGE = 6000;

export default function PdfLightbox({
  open,
  onClose,
  /** URL of the ORIGINAL uploaded PDF (null when the drawing predates source retention). */
  fileUrl,
  /** What to call this document — the original filename, not "Page N". */
  fileName,
  /** 1-based page to open on. */
  initialPage = 1,
  pageCount = 1,
  /** Full-resolution page image, used only when there is no source PDF. */
  fallbackImage = null,
  /** Extra caption under the filename (category, dimensions, …). */
  subtitle = null,
}) {
  const [pdf, setPdf] = useState(null);
  const [pageNumber, setPageNumber] = useState(initialPage);
  const [zoom, setZoom] = useState(1); // 1 === fit to screen
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [rendered, setRendered] = useState(null); // { canvas, pageNumber, bucket }

  const containerRef = useRef(null);
  const dragRef = useRef(null);
  // Rendered pages, keyed `page@bucket`. Cleared with the document, so switching drawings never
  // shows a page from the previous one.
  const cacheRef = useRef(new Map());
  const renderTokenRef = useRef(0);

  const totalPages = pdf?.numPages ?? pageCount ?? 1;

  // --- load the document ----------------------------------------------------
  useEffect(() => {
    if (!open || !fileUrl) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    cacheRef.current.clear();

    pdfService
      .loadPDFFromUrl(fileUrl)
      .then((doc) => {
        if (cancelled) {
          doc.destroy?.();
          return;
        }
        setPdf(doc);
      })
      .catch((err) => {
        if (!cancelled) setError(readError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, fileUrl]);

  // Release the document (and its worker-side memory) when it is replaced or the viewer unmounts.
  // Closing does NOT destroy it: re-opening the same drawing should be instant, and the render
  // cache below is only ever cleared when the DOCUMENT changes, which is the real boundary.
  useEffect(() => {
    if (!pdf) return undefined;
    return () => {
      pdf.destroy?.();
    };
  }, [pdf]);

  // Reset the view whenever the viewer is opened on a page.
  useEffect(() => {
    if (!open) return;
    setPageNumber(initialPage);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [open, initialPage]);

  // --- render the current page, lazily and cached ---------------------------
  //
  // Only the page being LOOKED AT is ever rasterised. The bucket is what makes zooming cheap:
  // the same raster serves every zoom step within it, and only crossing a bucket boundary costs
  // a re-render — at a higher resolution, so zooming in sharpens rather than blurs.
  const bucket = useMemo(() => Math.max(1, Math.ceil(zoom / ZOOM_BUCKET) * ZOOM_BUCKET), [zoom]);

  useEffect(() => {
    if (!open || !pdf) return undefined;
    const key = `${pageNumber}@${bucket}`;

    const cached = cacheRef.current.get(key);
    if (cached) {
      setRendered({ canvas: cached, pageNumber, bucket });
      return undefined;
    }

    const token = ++renderTokenRef.current;
    setLoading(true);

    // The device pixel ratio is part of the target: on a retina panel a 1× render is already
    // soft, which is half of why the old preview looked bad even before any zoom.
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const scale = 2 * bucket * dpr;

    pdfService
      .renderPageToCanvas(pdf, pageNumber, scale, { maxEdge: MAX_RENDER_EDGE })
      .then((canvas) => {
        if (token !== renderTokenRef.current) return; // a newer render overtook this one
        cacheRef.current.set(key, canvas);
        // Bound the cache: a long drawing set at several zoom levels would otherwise hold every
        // raster it ever produced. Oldest out first (Map preserves insertion order).
        if (cacheRef.current.size > 12) {
          cacheRef.current.delete(cacheRef.current.keys().next().value);
        }
        setRendered({ canvas, pageNumber, bucket });
      })
      .catch((err) => {
        if (token === renderTokenRef.current) setError(readError(err));
      })
      .finally(() => {
        if (token === renderTokenRef.current) setLoading(false);
      });

    return undefined;
  }, [open, pdf, pageNumber, bucket]);

  // Paint the cached raster into the visible canvas at the current zoom.
  const canvasRef = useRef(null);
  const [fit, setFit] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const source = rendered?.canvas;
    const target = canvasRef.current;
    const box = containerRef.current;
    if (!source || !target || !box) return;

    // "Fit to screen" is zoom 1 by definition, so every other zoom is a multiple of it.
    const available = { width: box.clientWidth - 48, height: box.clientHeight - 48 };
    const fitScale = Math.min(available.width / source.width, available.height / source.height);
    const width = Math.max(1, Math.round(source.width * fitScale * zoom));
    const height = Math.max(1, Math.round(source.height * fitScale * zoom));

    target.width = source.width;
    target.height = source.height;
    target.style.width = `${width}px`;
    target.style.height = `${height}px`;
    target.getContext('2d').drawImage(source, 0, 0);
    setFit({ width, height });
  }, [rendered, zoom]);

  // --- interaction ----------------------------------------------------------

  const zoomBy = useCallback((delta, origin = null) => {
    setZoom((current) => {
      const next = clamp(current * delta, MIN_ZOOM, MAX_ZOOM);
      if (origin && next !== current) {
        // Keep the point under the cursor fixed — the difference between a zoom that feels like
        // a map and one that feels like a slideshow.
        const ratio = next / current;
        setPan((p) => ({
          x: origin.x - (origin.x - p.x) * ratio,
          y: origin.y - (origin.y - p.y) * ratio,
        }));
      }
      return next;
    });
  }, []);

  const fitToScreen = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  // "Actual size": the sheet at its true on-screen scale (1 PDF point → 1 CSS pixel) rather than
  // shrunk to fit. The raster was built at `2 × bucket × dpr`, so this is the zoom at which it
  // lands 1:1 — derived from the render parameters, never a magic number.
  const actualSize = useCallback(() => {
    const source = rendered?.canvas;
    const box = containerRef.current;
    if (!source || !box) return;
    const available = { width: box.clientWidth - 48, height: box.clientHeight - 48 };
    const fitScale = Math.min(available.width / source.width, available.height / source.height);
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const renderScale = 2 * (rendered?.bucket ?? 1) * dpr;
    setZoom(clamp(1 / (fitScale * renderScale), MIN_ZOOM, MAX_ZOOM));
    setPan({ x: 0, y: 0 });
  }, [rendered]);

  // Plain wheel zooms — this is a drawing viewer, not a document with a scroll position, so the
  // wheel does the thing a user expects on a plan: it zooms.
  //
  // Attached NATIVELY and non-passively. React registers `wheel` as a passive listener, which
  // makes `preventDefault()` inside an `onWheel` prop a silent no-op — the page scrolls behind
  // the viewer and the zoom fights it. This is the only way to actually own the gesture.
  useEffect(() => {
    const box = containerRef.current;
    if (!open || !box) return undefined;

    const onWheel = (e) => {
      e.preventDefault();
      const rect = box.getBoundingClientRect();
      // Origin is measured from the viewport CENTRE, because that is the pan transform's origin.
      const origin = {
        x: e.clientX - rect.left - rect.width / 2,
        y: e.clientY - rect.top - rect.height / 2,
      };
      zoomBy(e.deltaY > 0 ? 1 / 1.12 : 1.12, origin);
    };

    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, [open, zoomBy]);

  const onPointerDown = (e) => {
    dragRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!dragRef.current) return;
    setPan({ x: e.clientX - dragRef.current.x, y: e.clientY - dragRef.current.y });
  };
  const onPointerUp = (e) => {
    dragRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const goTo = useCallback(
    (next) => {
      const target = clamp(next, 1, totalPages);
      setPageNumber(target);
      setPan({ x: 0, y: 0 });
    },
    [totalPages]
  );

  // Keyboard: Esc closes, arrows page, +/- zoom, 0 fits. A viewer without these is a viewer
  // people drive with the mouse only, which is slower than the thing it replaced.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') goTo(pageNumber + 1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') goTo(pageNumber - 1);
      else if (e.key === '+' || e.key === '=') zoomBy(1.2);
      else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.2);
      else if (e.key === '0') fitToScreen();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, goTo, pageNumber, zoomBy, fitToScreen]);

  if (!open) return null;

  const usingFallback = !fileUrl;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex flex-col bg-black/95">
      {/* --- toolbar -------------------------------------------------------- */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2.5 text-white">
        <div className="min-w-0 flex-1">
          {/* TASK 10 — the ORIGINAL filename. "Page 3" tells a user nothing about which of six
              uploaded drawings they are looking at; "LMS3226.pdf" tells them everything. */}
          <h2 className="truncate text-sm font-semibold" title={fileName}>
            {fileName}
          </h2>
          <p className="truncate text-xs text-white/50">
            {subtitle ? `${subtitle} · ` : ''}
            Page {pageNumber} of {totalPages}
            {usingFallback ? ' · rendered page image' : ' · original PDF'}
          </p>
        </div>

        {totalPages > 1 && !usingFallback && (
          <div className="flex items-center gap-1">
            <ToolButton onClick={() => goTo(pageNumber - 1)} disabled={pageNumber <= 1} title="Previous page">
              <ChevronLeft className="h-4 w-4" />
            </ToolButton>
            <span className="min-w-[3.5rem] text-center text-xs tabular-nums text-white/70">
              {pageNumber} / {totalPages}
            </span>
            <ToolButton onClick={() => goTo(pageNumber + 1)} disabled={pageNumber >= totalPages} title="Next page">
              <ChevronRight className="h-4 w-4" />
            </ToolButton>
          </div>
        )}

        <div className="flex items-center gap-1">
          <ToolButton onClick={() => zoomBy(1 / 1.2)} title="Zoom out (−)">
            <ZoomOut className="h-4 w-4" />
          </ToolButton>
          <span className="min-w-[3.5rem] text-center text-xs tabular-nums text-white/70">
            {Math.round(zoom * 100)}%
          </span>
          <ToolButton onClick={() => zoomBy(1.2)} title="Zoom in (+)">
            <ZoomIn className="h-4 w-4" />
          </ToolButton>
          <ToolButton onClick={fitToScreen} title="Fit to screen (0)">
            <Maximize2 className="h-4 w-4" />
          </ToolButton>
          <ToolButton onClick={actualSize} disabled={usingFallback} title="Actual size">
            <Scan className="h-4 w-4" />
          </ToolButton>
          <ToolButton onClick={onClose} title="Close (Esc)">
            <X className="h-5 w-5" />
          </ToolButton>
        </div>
      </div>

      {/* --- viewport ------------------------------------------------------- */}
      <div
        ref={containerRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="relative flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
      >
        {error ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-white/70">
            <FileWarning className="h-8 w-8" />
            <p className="max-w-md text-sm">{error}</p>
          </div>
        ) : (
          <div
            className="absolute left-1/2 top-1/2 flex items-center justify-center"
            style={{
              transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px))`,
            }}
          >
            {usingFallback ? (
              <img
                src={fallbackImage}
                alt={fileName}
                draggable={false}
                className="max-w-none select-none bg-white shadow-2xl"
                style={{ width: `${Math.round(zoom * 100)}%`, minWidth: 320 }}
              />
            ) : (
              <canvas
                ref={canvasRef}
                className="select-none bg-white shadow-2xl"
                style={{ width: fit.width || undefined, height: fit.height || undefined }}
              />
            )}
          </div>
        )}

        {loading && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="flex items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-sm text-white">
              <Loader2 className="h-4 w-4 animate-spin" />
              Rendering…
            </span>
          </div>
        )}
      </div>

      {usingFallback && (
        <div className="border-t border-white/10 px-4 py-2 text-center text-xs text-white/50">
          This drawing has no original PDF on file (it was uploaded before source documents were
          kept), so its stored full-resolution page image is shown instead. Re-upload the drawing
          to preview the original document.
        </div>
      )}
    </div>,
    document.body
  );
}

function ToolButton({ children, onClick, disabled, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="rounded p-1.5 text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
    >
      {children}
    </button>
  );
}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function readError(err) {
  const message = err?.message || 'The drawing could not be opened.';
  if (/missing pdf|unexpected server response|404/i.test(message)) {
    return 'The original PDF for this drawing could not be found on the server. Re-upload the drawing to restore it.';
  }
  return message;
}

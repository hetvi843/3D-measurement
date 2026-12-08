// ASC 3D Takeoff — single-drawing uploader.
//
// Shared low-level routine that turns ONE blueprint PDF into one persisted takeoff drawing:
//   1. render every page to images client-side (pdfService)
//   2. create the drawing row (POST /drawings) carrying name + original file size
//   3. append each page image (POST /drawings/:id/pages)
//
// It reports a single 0→1 progress fraction (rendering is the first half, page upload the
// second) so the UI can show a determinate bar. Used by the Drawing Manager; the takeoff
// Landing flow keeps its own merged-upload path (useTakeoffSync.uploadDrawing).

import { pdfService } from './pdfService';
import { extractTextLayer, extractWallSegments } from './pdfVectorService';
import { takeoffApi } from './resources';

// Human-readable stage the UI shows while a drawing is being uploaded (Task 1). The lifecycle
// is: read the PDF → render its pages → create the drawing row → persist the page images.
export const UPLOAD_STAGES = {
  uploading: 'Uploading PDF…',
  processing: 'Processing PDF…',
  creating: 'Creating Drawing…',
  preparing: 'Preparing Workspace…',
  done: 'Done',
};

/**
 * Render + persist one PDF as a drawing under a project.
 * @param {string} projectId
 * @param {File} file PDF file
 * @param {(fraction:number, stage:string)=>void} [onProgress] 0→1 progress + lifecycle stage
 * @returns {Promise<object>} the created drawing (API shape)
 */
export async function uploadDrawingFile(projectId, file, onProgress) {
  const report = (f, stage) => {
    if (typeof onProgress === 'function') onProgress(Math.max(0, Math.min(1, f)), stage);
  };

  // 1. Read + render pages (first half of the progress bar).
  report(0, 'uploading');
  const pages = await pdfService.extractAllPages(file, (done, total) => {
    report(total ? (done / total) * 0.5 : 0, 'processing');
  });

  // 1b. Extract each page's VECTOR data — the text it already contains (with exact glyph
  // positions) and its line work. This is the AI pipeline's best input by a wide margin: it is
  // what lets the boundary engine trace real closed rooms with no OCR and no vision model.
  // It is captured HERE, at upload, because this is the only moment we hold the original PDF —
  // and it is persisted with the page, so AI Assist works on this drawing forever after, not
  // just in the session that uploaded it. A scanned PDF yields nothing, and that is fine: the
  // server falls back to an OCR engine and says so.
  const vectors = await extractPageVectors(file, pages);

  // 2. Create the drawing row — and KEEP THE SOURCE PDF with it.
  //
  // Extracting vectors once, at upload, and then discarding the PDF is what made "this page has
  // no vector line work" a permanent, unfixable condition for every drawing already in the
  // system. Keeping the source means the extraction can always be redone: after a parser fix,
  // with a better engine, or simply because the drawing was uploaded by an older client.
  report(0.5, 'creating');
  const drawing = await takeoffApi.createDrawing(projectId, {
    name: file.name || 'Drawing',
    originalFileName: file.name || null,
    fileSize: file.size ?? null,
    sourceFile: await toDataUrl(file),
  });

  // 3. Upload page images (second half of the progress bar).
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    await takeoffApi.addPage(projectId, drawing.id, {
      clientId: p.id,
      pageNum: p.pageNum ?? 0,
      name: p.name ?? null,
      category: p.category || 'other',
      width: p.width ?? null,
      height: p.height ?? null,
      fullImage: p.fullImage,
      thumbnail: p.thumbnail,
      vectors: vectors[i] ?? null,
    });
    report(0.5 + ((i + 1) / Math.max(1, pages.length)) * 0.5, 'preparing');
  }

  report(1, 'done');
  return { ...drawing, pageCount: pages.length };
}

/**
 * Re-extract an EXISTING drawing's vector line work from its original PDF.
 *
 * The repair path for the drawings that report "no vector line work available": they were
 * uploaded before the platform extracted vectors (or before the Form-XObject bug in the extractor
 * was fixed), and the source PDF was never kept, so there was nothing on the server to re-read.
 * The user re-attaches the PDF here; we parse it in the browser exactly as an upload would, and
 * send the result. Their measurements, rooms and assets are untouched — only the geometry the AI
 * reads from is refreshed.
 *
 * @param {string} projectId
 * @param {string} drawingId
 * @param {File} file            the original PDF
 * @param {Array} pages          the drawing's pages, as the store holds them ({ id, pageNum, width })
 * @returns {Promise<{updated: Array, skipped: Array}>}
 */
export async function reextractDrawingVectors(projectId, drawingId, file, pages) {
  const pdf = await pdfService.loadPDF(file);

  if (pdf.numPages !== pages.length) {
    // Not fatal — the pages that DO line up are still worth repairing — but the user must be told
    // that they may have attached a different revision of the drawing.
    console.warn(
      `[reextract] the PDF has ${pdf.numPages} page(s) and the drawing has ${pages.length}. ` +
        'Only the pages that match will be updated.'
    );
  }

  const extracted = await Promise.all(
    pages.map(async (page) => {
      const pageNum = page.pageNum ?? 1;
      if (pageNum < 1 || pageNum > pdf.numPages) return { clientId: page.id, pageNum, vectors: null };

      const [textBlocks, segments] = await Promise.all([
        extractTextLayer(pdf, pageNum, page.width),
        extractWallSegments(pdf, pageNum, page.width),
      ]);
      return {
        clientId: page.id,
        pageNum,
        vectors: textBlocks.length || segments.length ? { textBlocks, segments } : null,
      };
    })
  );

  return takeoffApi.reextractVectors(projectId, drawingId, {
    pages: extracted,
    sourceFile: await toDataUrl(file),
  });
}

/** A File → a base64 data URL, which is how every binary already reaches this API. */
function toDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Pull the text layer + line work out of every page. Best-effort by design: a drawing must still
 * upload when its vectors can't be read (a scan, an unusual producer, a corrupt page), so a
 * failure here degrades the AI's input — it never blocks the upload.
 */
async function extractPageVectors(file, pages) {
  try {
    const pdf = await pdfService.loadPDF(file);

    return await Promise.all(
      pages.map(async (page) => {
        const [textBlocks, segments] = await Promise.all([
          extractTextLayer(pdf, page.pageNum, page.width),
          extractWallSegments(pdf, page.pageNum, page.width),
        ]);
        return textBlocks.length || segments.length ? { textBlocks, segments } : null;
      })
    );
  } catch (error) {
    console.warn('[upload] vector extraction skipped:', error?.message);
    return pages.map(() => null);
  }
}

export default uploadDrawingFile;

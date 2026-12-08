import * as pdfjsLib from 'pdfjs-dist';

// Configure PDF.js worker - use CDN for reliability
const pdfjsVersion = pdfjsLib.version;
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsVersion}/pdf.worker.min.mjs`;

export const pdfService = {
  async loadPDF(file) {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    return pdf;
  },

  /**
   * Open a PDF that already lives on the server, by URL.
   *
   * This is what lets the preview show the ORIGINAL uploaded document rather than a re-rendered
   * raster of it: the drawing's source PDF is served from /api/files, and pdf.js streams it. The
   * document handle is expensive to build and cheap to keep, so callers cache it per drawing.
   */
  async loadPDFFromUrl(url) {
    return pdfjsLib.getDocument({ url }).promise;
  },

  // Render a page to a canvas. `scale` is a base multiplier; we additionally clamp the final
  // raster so a single page never blows past `maxEdge` px on its long edge (keeps memory bounded
  // on large-format blueprints) while still rendering crisper than the old 1.5× default so lines
  // stay sharp when zooming and measurements read accurately (Task 12).
  //
  // `maxEdge` is a parameter rather than a constant because the two callers want different
  // ceilings: the measurement canvas needs a bounded working raster, the full-screen preview
  // needs the page to stay sharp when the user zooms into it.
  async renderPageToCanvas(pdf, pageNumber, scale = 2.0, { maxEdge = 2600 } = {}) {
    const page = await pdf.getPage(pageNumber);
    const base = page.getViewport({ scale });

    const longEdge = Math.max(base.width, base.height);
    const effectiveScale = longEdge > maxEdge ? scale * (maxEdge / longEdge) : scale;
    const viewport = page.getViewport({ scale: effectiveScale });

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    canvas.height = viewport.height;
    canvas.width = viewport.width;

    await page.render({
      canvasContext: context,
      viewport: viewport,
    }).promise;

    return canvas;
  },

  async generateThumbnail(pdf, pageNumber, maxWidth = 200) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    
    const scale = maxWidth / viewport.width;
    const scaledViewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    canvas.height = scaledViewport.height;
    canvas.width = scaledViewport.width;

    await page.render({
      canvasContext: context,
      viewport: scaledViewport,
    }).promise;

    return canvas.toDataURL('image/png');
  },

  // `onProgress(done, total)` is invoked after each page renders (optional). Used by the
  // Drawing Manager to show per-page extraction progress; callers that omit it are unaffected.
  async extractAllPages(file, onProgress) {
    const pdf = await this.loadPDF(file);
    const totalPages = pdf.numPages;
    const pages = [];

    for (let i = 1; i <= totalPages; i++) {
      const thumbnail = await this.generateThumbnail(pdf, i);
      const fullCanvas = await this.renderPageToCanvas(pdf, i);

      pages.push({
        id: `page-${i}-${Date.now()}`,
        pageNum: i,
        thumbnail,
        fullImage: fullCanvas.toDataURL('image/png'),
        category: 'other',
        width: fullCanvas.width,
        height: fullCanvas.height,
      });

      if (typeof onProgress === 'function') onProgress(i, totalPages);
    }

    return pages;
  },
};

// ASC 3D Takeoff — Manage Pages.
//
// Two client complaints are answered here, and both are about IDENTITY and LEGIBILITY:
//
//   TASK 10  A page was labelled "Page 1", "Page 2", "Page 3". With six drawings uploaded, that
//            names nothing. The uploaded FILENAME is what the user recognises, so that is what
//            the card shows — "LMS3226.pdf" — with "Page N" kept only as the qualifier for a
//            multi-page document, or as the fallback when no filename was ever recorded.
//
//   TASK 9   Preview opened a ~200px thumbnail stretched across a modal. Enlarging a thumbnail
//            cannot add detail, so it produced a blurred blueprint. Preview now opens the
//            ORIGINAL PDF in a full-screen viewer (see PdfLightbox) at a resolution matched to
//            the screen, with zoom and pan.
//
// The grid still uses thumbnails — that is what a thumbnail is FOR, and it keeps the page light.

import React, { useState } from 'react';
import { Eye, Edit2, Check, X, FileText } from 'lucide-react';
import useStore from '../store/useStore';
import PdfLightbox from './takeoff/PdfLightbox';
import { takeoffFileUrl } from '../services/resources';

const PageManager = ({ drawing = null }) => {
  const { pdfPages, updatePageCategory, updatePageName } = useStore();
  const [previewPage, setPreviewPage] = useState(null);
  const [editingPage, setEditingPage] = useState(null);
  const [editName, setEditName] = useState('');

  const categories = [
    { value: 'floor', label: 'Floor Plan', color: 'bg-blue-100 text-blue-800' },
    { value: 'elevation', label: 'Elevation', color: 'bg-green-100 text-green-800' },
    { value: 'roof', label: 'Roof', color: 'bg-orange-100 text-orange-800' },
    { value: 'ceiling', label: 'Ceiling', color: 'bg-purple-100 text-purple-800' },
    { value: 'siteplan', label: 'Site Plan', color: 'bg-teal-100 text-teal-800' },
    { value: 'other', label: 'Other', color: 'bg-gray-100 text-gray-800' },
  ];

  // The URL of the drawing's ORIGINAL uploaded PDF. Null for a drawing uploaded before source
  // documents were retained — the lightbox then falls back to the stored full-resolution page
  // image, which is still far better than a thumbnail, and says so.
  const sourceUrl = drawing?.sourceFileKey ? takeoffFileUrl(drawing.sourceFileKey) : null;

  // TASK 10 — what this page is CALLED. The user's own label wins (they set it deliberately),
  // then the uploaded filename, and only then the positional "Page N" that meant nothing.
  const displayName = (page) => page.name || documentName(page);
  const documentName = (page) =>
    drawing?.originalFileName || drawing?.name || `Page ${page.pageNum}`;

  const handleStartEdit = (page) => {
    setEditingPage(page.id);
    setEditName(page.name || documentName(page));
  };

  const handleSaveName = (pageId) => {
    updatePageName(pageId, editName);
    setEditingPage(null);
  };

  const handleCancelEdit = () => {
    setEditingPage(null);
    setEditName('');
  };

  return (
    <div className="h-full overflow-auto p-3 pb-24 sm:p-6">
      <div className="max-w-7xl mx-auto">
        <div className="mb-6">
          <h2 className="mb-1 text-xl font-bold sm:mb-2 sm:text-2xl">Manage Pages</h2>
          <p className="text-muted-foreground">
            Categorize your blueprint pages and add custom labels
            {drawing?.originalFileName && (
              <>
                {' — from '}
                <span className="font-medium text-foreground">{drawing.originalFileName}</span>
              </>
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {pdfPages.map((page) => (
            <div
              key={page.id}
              className="bg-card border border-border rounded-lg overflow-hidden hover:shadow-lg transition-shadow"
            >
              <div className="aspect-[1/1.414] bg-muted relative group">
                <img
                  src={page.thumbnail}
                  alt={displayName(page)}
                  className="w-full h-full object-contain"
                />

                {/* Opens the ORIGINAL document, not this thumbnail. */}
                <button
                  onClick={() => setPreviewPage(page)}
                  className="absolute top-2 right-2 bg-background/90 hover:bg-background p-2 rounded transition-colors opacity-0 group-hover:opacity-100"
                  title={sourceUrl ? 'Open the original PDF' : 'Open full-resolution preview'}
                >
                  <Eye className="w-4 h-4" />
                </button>

                <div className="absolute top-2 left-2 bg-background/90 px-2 py-1 rounded text-xs font-medium text-muted-foreground">
                  Page {page.pageNum}
                </div>
              </div>

              <div className="p-4">
                {/* Editable Page Name */}
                <div className="mb-3">
                  <label className="block text-xs font-medium mb-1 text-muted-foreground">Page Label</label>
                  {editingPage === page.id ? (
                    <div className="flex gap-1">
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveName(page.id);
                          if (e.key === 'Escape') handleCancelEdit();
                        }}
                        className="flex-1 px-2 py-1 text-sm border border-input rounded bg-background focus:ring-2 focus:ring-ring focus:outline-none"
                        autoFocus
                      />
                      <button
                        onClick={() => handleSaveName(page.id)}
                        className="p-1 hover:bg-accent rounded transition-colors"
                        title="Save"
                      >
                        <Check className="w-4 h-4 text-green-600" />
                      </button>
                      <button
                        onClick={handleCancelEdit}
                        className="p-1 hover:bg-accent rounded transition-colors"
                        title="Cancel"
                      >
                        <X className="w-4 h-4 text-red-600" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm truncate" title={displayName(page)}>
                          {displayName(page)}
                        </div>
                        {/* The source document, when the label above is the user's own name for
                            the page — so the file it came from is never lost. */}
                        {page.name && drawing?.originalFileName && (
                          <div className="flex items-center gap-1 text-[11px] text-muted-foreground truncate">
                            <FileText className="w-3 h-3 flex-shrink-0" />
                            <span className="truncate">{drawing.originalFileName}</span>
                          </div>
                        )}
                      </div>
                      <button
                        onClick={() => handleStartEdit(page)}
                        className="p-1 hover:bg-accent rounded transition-colors"
                        title="Edit label"
                      >
                        <Edit2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                <label className="block text-xs font-medium mb-1 text-muted-foreground">Category</label>
                <select
                  value={page.category}
                  onChange={(e) => updatePageCategory(page.id, e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-input rounded-md bg-background focus:ring-2 focus:ring-ring focus:outline-none"
                >
                  {categories.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>

                <div className="mt-3">
                  {categories.map(
                    (cat) =>
                      page.category === cat.value && (
                        <span
                          key={cat.value}
                          className={`inline-block px-2 py-1 rounded text-xs font-medium ${cat.color}`}
                        >
                          {cat.label}
                        </span>
                      )
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {pdfPages.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">
            <p>No pages uploaded yet. Go back to upload PDFs.</p>
          </div>
        )}
      </div>

      {/* TASKS 9/11/12/13 — the real document, full screen, with zoom and pan. */}
      <PdfLightbox
        open={Boolean(previewPage)}
        onClose={() => setPreviewPage(null)}
        fileUrl={sourceUrl}
        fileName={previewPage ? displayName(previewPage) : ''}
        initialPage={previewPage?.pageNum ?? 1}
        pageCount={drawing?.pageCount ?? pdfPages.length}
        fallbackImage={previewPage?.fullImage || previewPage?.thumbnail}
        subtitle={
          previewPage
            ? categories.find((c) => c.value === previewPage.category)?.label ?? null
            : null
        }
      />
    </div>
  );
};

export default PageManager;

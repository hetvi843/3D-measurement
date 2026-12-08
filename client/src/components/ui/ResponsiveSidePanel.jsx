// ASC 3D Takeoff — a side panel that docks on desktop and becomes a drawer on smaller screens.
//
// ≥ lg (1024px): rendered in place exactly like the old fixed-width column beside the canvas.
// < lg: a 320px column would leave a phone with a ~70px canvas (or push the panel off-screen),
// so it turns into an off-canvas drawer that slides in from the right, opened by a floating
// button and dismissed by the backdrop, the close button or Escape. CSS-only breakpoint switch
// (no resize listeners), so there is no layout flash and SSR-style first paint is correct.

import React, { useEffect, useState } from 'react';
import { PanelRightOpen, X } from 'lucide-react';

export default function ResponsiveSidePanel({
  className = '',
  label = 'Tools & details',
  as: Tag = 'div',
  children,
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      {/* Floating opener — mobile/tablet only. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-medium text-primary-foreground shadow-lg shadow-slate-900/20 lg:hidden ${
          open ? 'hidden' : ''
        }`}
        aria-label={`Open ${label}`}
      >
        <PanelRightOpen className="h-4 w-4" />
        {label}
      </button>

      {/* Backdrop — mobile/tablet only. */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      <Tag
        className={`${className} fixed inset-y-0 right-0 z-50 w-[min(22rem,92vw)] shadow-2xl transition-transform duration-200 ease-out lg:static lg:z-auto lg:shadow-none lg:transition-none ${
          open ? 'translate-x-0' : 'translate-x-full'
        } lg:translate-x-0`}
        aria-label={label}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card px-4 py-2.5 lg:hidden">
          <span className="text-sm font-semibold">{label}</span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-slate-100"
            aria-label={`Close ${label}`}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </Tag>
    </>
  );
}

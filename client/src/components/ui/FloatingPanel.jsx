// ASC 3D Takeoff — FloatingPanel (TASK 1).
//
// The panel primitive the Inspector and the AI panels are built on. It behaves like a Figma
// inspector: opaque, elevated, draggable by its header, resizable from its edges and corners,
// minimizable, maximizable, and dockable to the right rail.
//
// The four things that were actually wrong with the old inspector, and how each is fixed:
//
//   TRANSPARENT     `bg-card` compiled to NOTHING, because `card` was never registered in
//                   tailwind.config.js (the CSS variable existed; the Tailwind colour did not).
//                   The panel had no background at all — the blueprint wasn't showing through a
//                   translucent surface, it was showing through an absent one. Fixed at the
//                   config, so every `bg-card` in the app is opaque now. This panel additionally
//                   layers a backdrop blur behind a near-opaque surface, which is what gives the
//                   frosted-glass feel without ever letting drawing lines read through the text.
//   POOR Z-INDEX    it rendered INSIDE the scrolling sidebar, so it inherited that stacking
//                   context and fought with every other overlay. This renders through a PORTAL,
//                   straight into <body>, above everything (Z.panel), with no ancestor able to
//                   clip it, scroll it, or trap it in a stacking context.
//   HARD DROPDOWNS  a <select> inside a clipped, scrolling container. Now the panel is its own
//                   surface with room to breathe, and the panel body scrolls independently.
//   HARD TO CLOSE   one small icon. Now: a real close button, Escape, and the panel remembers
//                   that you closed it.
//
// Geometry (position, size, docked/minimized) is remembered per `id` in localStorage, so the
// panel you arranged is the panel you get back tomorrow.

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Minus,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  GripHorizontal,
} from 'lucide-react';

// The app's ACTUAL stacking order, recorded in one place so overlays stop fighting.
// (These are the values already in use elsewhere — AppShell's header, ConfirmDialog/GlobalSearch,
// CalibrationDialog, ToastContext — not aspirational ones. A floating panel deliberately sits
// ABOVE the chrome and the canvas, and BELOW anything modal: a dialog that asks a question, and a
// toast that reports an outcome, must never be covered by a panel the user can simply move.)
export const Z = {
  appHeader: 30, // AppShell sticky header
  canvasOverlay: 40, // canvas-anchored affordances
  panel: 60, // FloatingPanel — Inspector, AI Assist
  contextMenu: 90, // right-click menu
  dialog: 95, // CalibrationDialog, ConfirmDialog
  toast: 100, // always on top
};

const MIN_WIDTH = 280;
const MIN_HEIGHT = 180;
const DOCK_WIDTH = 340;
const HEADER_HEIGHT = 40;
// Below this viewport width a floating panel is worse than useless — it covers the drawing it
// is describing. The panel becomes a bottom sheet instead.
const COMPACT_BREAKPOINT = 900;

const storageKey = (id) => `panel:${id}`;

function readGeometry(id, fallback) {
  try {
    const raw = window.localStorage.getItem(storageKey(id));
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function writeGeometry(id, geometry) {
  try {
    window.localStorage.setItem(storageKey(id), JSON.stringify(geometry));
  } catch {
    /* private mode / quota — the panel just won't remember, which is survivable */
  }
}

// Keep the panel reachable: never let a saved position strand it off-screen (a smaller monitor,
// a resized window, a second display that's gone).
function clampToViewport(geometry) {
  const maxX = Math.max(0, window.innerWidth - 120);
  const maxY = Math.max(0, window.innerHeight - HEADER_HEIGHT);
  return {
    ...geometry,
    x: Math.min(Math.max(geometry.x, -geometry.width + 120), maxX),
    y: Math.min(Math.max(geometry.y, 0), maxY),
    width: Math.min(Math.max(geometry.width, MIN_WIDTH), window.innerWidth),
    height: Math.min(Math.max(geometry.height, MIN_HEIGHT), window.innerHeight),
  };
}

/**
 * @param {object} props
 * @param {string}  props.id            stable id — keys the remembered geometry
 * @param {boolean} props.open
 * @param {Function} props.onClose
 * @param {React.ReactNode} props.title
 * @param {React.ReactNode} [props.icon]
 * @param {React.ReactNode} [props.actions]   extra header buttons (left of the window controls)
 * @param {React.ReactNode} [props.footer]    pinned below the scrolling body
 * @param {object} [props.defaultGeometry]    { x, y, width, height }
 * @param {boolean} [props.defaultDocked]
 */
export default function FloatingPanel({
  id,
  open,
  onClose,
  title,
  icon = null,
  actions = null,
  footer = null,
  children,
  defaultGeometry = null,
  defaultDocked = false,
}) {
  const initial = defaultGeometry || {
    width: 360,
    height: 520,
    x: typeof window !== 'undefined' ? window.innerWidth - 400 : 40,
    y: 96,
  };

  const [state, setState] = useState(() =>
    readGeometry(id, { ...initial, docked: defaultDocked, minimized: false, maximized: false })
  );
  const [compact, setCompact] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < COMPACT_BREAKPOINT
  );
  const [interacting, setInteracting] = useState(false);

  const panelRef = useRef(null);
  const dragRef = useRef(null);

  // Persist whatever the user arranged.
  useEffect(() => {
    if (open) writeGeometry(id, state);
  }, [id, state, open]);

  // Responsive: a narrow viewport switches to a bottom sheet, and back again on resize. Also
  // re-clamps a floating panel that a window resize would otherwise strand off-screen.
  useEffect(() => {
    const onResize = () => {
      setCompact(window.innerWidth < COMPACT_BREAKPOINT);
      setState((s) => (s.docked || s.maximized ? s : clampToViewport(s)));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Escape closes — the thing the old inspector made hard.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      const target = event.target;
      const tag = (target?.tagName || '').toLowerCase();
      // Don't steal Escape from a field the user is typing in.
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useLayoutEffect(() => {
    if (open && !state.docked && !state.maximized) {
      setState((s) => clampToViewport(s));
    }
    // Only on open — re-clamping on every state change would fight the drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // --- drag / resize -------------------------------------------------------
  // One pointer handler for both. Pointer capture means the gesture keeps working even when the
  // cursor leaves the panel (or crosses the Konva canvas, which otherwise swallows the events).
  const startGesture = useCallback(
    (event, mode) => {
      if (state.docked || state.maximized) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture?.(event.pointerId);

      dragRef.current = {
        mode,
        startX: event.clientX,
        startY: event.clientY,
        origin: { ...state },
      };
      setInteracting(true);
    },
    [state]
  );

  const onPointerMove = useCallback((event) => {
    const drag = dragRef.current;
    if (!drag) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    const { mode, origin } = drag;

    setState((s) => {
      if (mode === 'move') {
        return clampToViewport({ ...s, x: origin.x + dx, y: origin.y + dy });
      }

      let { x, y, width, height } = origin;
      if (mode.includes('e')) width = origin.width + dx;
      if (mode.includes('s')) height = origin.height + dy;
      if (mode.includes('w')) {
        width = origin.width - dx;
        x = origin.x + dx;
      }
      if (mode.includes('n')) {
        height = origin.height - dy;
        y = origin.y + dy;
      }

      // Clamp the size FIRST, then correct the origin, so dragging a west/north edge past the
      // minimum stops growing the panel in the opposite direction instead of shunting it.
      const clampedWidth = Math.max(MIN_WIDTH, width);
      const clampedHeight = Math.max(MIN_HEIGHT, height);
      if (mode.includes('w')) x = origin.x + (origin.width - clampedWidth);
      if (mode.includes('n')) y = origin.y + (origin.height - clampedHeight);

      return clampToViewport({ ...s, x, y, width: clampedWidth, height: clampedHeight });
    });
  }, []);

  const endGesture = useCallback((event) => {
    if (!dragRef.current) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    dragRef.current = null;
    setInteracting(false);
  }, []);

  if (!open) return null;

  const docked = state.docked || compact;
  const { minimized, maximized } = state;

  // --- layout --------------------------------------------------------------
  let style;
  if (compact) {
    // Bottom sheet.
    style = { left: 0, right: 0, bottom: 0, top: 'auto', width: '100%', height: minimized ? HEADER_HEIGHT : '55vh' };
  } else if (state.docked) {
    style = { right: 0, top: 64, bottom: 0, width: DOCK_WIDTH, height: 'auto' };
  } else if (maximized) {
    style = { left: 16, top: 72, width: 'calc(100vw - 32px)', height: 'calc(100vh - 96px)' };
  } else {
    style = {
      left: state.x,
      top: state.y,
      width: state.width,
      height: minimized ? HEADER_HEIGHT : state.height,
    };
  }

  const body = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={typeof title === 'string' ? title : 'Panel'}
      className={[
        'fixed flex flex-col overflow-hidden',
        // OPAQUE. `bg-card` is a real colour now; the /95 + blur is a frosted finish on top of a
        // surface that is already solid, never a substitute for one.
        'bg-card text-card-foreground supports-[backdrop-filter]:bg-card/95 supports-[backdrop-filter]:backdrop-blur-xl',
        'border border-border shadow-2xl ring-1 ring-black/5',
        compact ? 'rounded-t-xl' : state.docked ? 'rounded-none border-r-0' : 'rounded-xl',
        // Smooth on state changes (dock, maximize, minimize) but INSTANT while dragging —
        // a transition during a drag makes the panel lag behind the cursor.
        interacting ? '' : 'transition-[width,height,left,top,right,bottom] duration-200 ease-out',
        'motion-reduce:transition-none',
      ].join(' ')}
      style={{ ...style, zIndex: Z.panel }}
    >
      {/* Header — the drag handle. */}
      <div
        onPointerDown={(e) => {
          // Only the bar itself drags; a click on a header button must not start a gesture.
          if (e.target.closest('button')) return;
          startGesture(e, 'move');
        }}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onDoubleClick={() => setState((s) => ({ ...s, maximized: !s.maximized, minimized: false }))}
        className={[
          'flex h-10 flex-shrink-0 items-center gap-2 border-b border-border px-3',
          'bg-muted/50 select-none',
          docked || maximized ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
        ].join(' ')}
      >
        {!docked && !maximized && (
          <GripHorizontal className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground/60" />
        )}
        {icon}
        <h3 className="flex-1 truncate text-sm font-semibold">{title}</h3>

        <div className="flex flex-shrink-0 items-center gap-0.5">
          {actions}

          {!compact && (
            <PanelButton
              onClick={() => setState((s) => ({ ...s, docked: !s.docked, maximized: false }))}
              title={state.docked ? 'Undock (float)' : 'Dock to the right'}
            >
              {state.docked ? <PanelRightOpen className="h-4 w-4" /> : <PanelRightClose className="h-4 w-4" />}
            </PanelButton>
          )}

          <PanelButton
            onClick={() => setState((s) => ({ ...s, minimized: !s.minimized, maximized: false }))}
            title={minimized ? 'Restore' : 'Minimize'}
          >
            {minimized ? <Maximize2 className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
          </PanelButton>

          {!compact && !state.docked && (
            <PanelButton
              onClick={() => setState((s) => ({ ...s, maximized: !s.maximized, minimized: false }))}
              title={maximized ? 'Restore' : 'Maximize'}
            >
              {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </PanelButton>
          )}

          <PanelButton onClick={onClose} title="Close (Esc)" danger>
            <X className="h-4 w-4" />
          </PanelButton>
        </div>
      </div>

      {!minimized && (
        <>
          <div className="flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>
          {footer && (
            <div className="flex-shrink-0 border-t border-border bg-muted/30 p-3">{footer}</div>
          )}
        </>
      )}

      {/* Resize affordances — edges and corners, only when actually floating. */}
      {!docked && !maximized && !minimized && (
        <>
          {['n', 's', 'e', 'w'].map((edge) => (
            <ResizeHandle
              key={edge}
              mode={edge}
              onPointerDown={(e) => startGesture(e, edge)}
              onPointerMove={onPointerMove}
              onPointerUp={endGesture}
              onPointerCancel={endGesture}
            />
          ))}
          {['nw', 'ne', 'sw', 'se'].map((corner) => (
            <ResizeHandle
              key={corner}
              mode={corner}
              onPointerDown={(e) => startGesture(e, corner)}
              onPointerMove={onPointerMove}
              onPointerUp={endGesture}
              onPointerCancel={endGesture}
            />
          ))}
        </>
      )}
    </div>
  );

  // Portal to <body>: no ancestor's overflow, transform or z-index can clip or trap the panel.
  return createPortal(body, document.body);
}

function PanelButton({ onClick, title, danger = false, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={[
        'rounded p-1 text-muted-foreground transition-colors',
        danger ? 'hover:bg-destructive hover:text-destructive-foreground' : 'hover:bg-accent hover:text-accent-foreground',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

const HANDLE_CLASS = {
  n: 'left-2 right-2 top-0 h-1.5 cursor-ns-resize',
  s: 'left-2 right-2 bottom-0 h-1.5 cursor-ns-resize',
  e: 'top-2 bottom-2 right-0 w-1.5 cursor-ew-resize',
  w: 'top-2 bottom-2 left-0 w-1.5 cursor-ew-resize',
  nw: 'left-0 top-0 h-3 w-3 cursor-nwse-resize',
  ne: 'right-0 top-0 h-3 w-3 cursor-nesw-resize',
  sw: 'left-0 bottom-0 h-3 w-3 cursor-nesw-resize',
  se: 'right-0 bottom-0 h-3 w-3 cursor-nwse-resize',
};

function ResizeHandle({ mode, ...handlers }) {
  return (
    <div
      {...handlers}
      // touch-none stops the browser from panning the page instead of resizing on a touch device.
      className={`absolute touch-none ${HANDLE_CLASS[mode]}`}
      style={{ zIndex: 1 }}
    />
  );
}

export { FloatingPanel };

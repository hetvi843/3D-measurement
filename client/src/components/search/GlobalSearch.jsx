// ASC 3D Takeoff — Global Search (Ctrl/⌘+K command palette).
//
// A self-contained header widget: it renders its own trigger button AND the search dialog,
// and registers a global Ctrl/⌘+K shortcut to open it. Mounted in each authenticated shell
// header (AppShell + the takeoff TopNav); only one is ever mounted at a time, so the
// shortcut never double-fires.
//
// Behaviour:
//   • Ctrl/⌘+K (from anywhere) opens the dialog and focuses the input; Escape closes it.
//   • Typing filters instantly — queries are debounced (200 ms) and each new query aborts
//     the previous in-flight request, so there are no duplicate/racey requests.
//   • Results are grouped (Projects / Drawings / Buildings / Assets / Assessments).
//   • ↑/↓ move the highlight across all results, Enter navigates to the highlighted item,
//     and clicking a result navigates too. Selecting always closes + resets the dialog.
//   • Proper loading, empty ("No matching results.") and error states.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Loader2,
  FolderKanban,
  Files,
  Building2,
  Boxes,
  ClipboardList,
} from 'lucide-react';
import { searchApi } from '../../services/resources';
import { apiErrorMessage } from '../../utils/apiError';

const MIN_QUERY = 2;
const DEBOUNCE_MS = 200;

// Display order + labels + row icon for each result group. Order here is the order shown.
const GROUPS = [
  { key: 'projects', label: 'Projects', icon: FolderKanban },
  { key: 'drawings', label: 'Drawings', icon: Files },
  { key: 'buildings', label: 'Buildings', icon: Building2 },
  { key: 'assets', label: 'Assets', icon: Boxes },
  { key: 'assessments', label: 'Assessments', icon: ClipboardList },
];

// macOS shows ⌘, everyone else Ctrl. Best-effort platform sniff (display only).
const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

export default function GlobalSearch({ variant = 'light' }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [results, setResults] = useState(null); // null = not searched yet
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef(null);
  const listRef = useRef(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setDebounced('');
    setResults(null);
    setError(null);
    setActiveIndex(0);
  }, []);

  // Global Ctrl/⌘+K toggles the palette (works from anywhere in the shell).
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Focus the input when the dialog opens.
  useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [open]);

  // Debounce the raw query into the value we actually search on.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  // Run the search whenever the debounced term changes. Each run aborts the previous one,
  // so fast typing never leaves overlapping requests (no duplicates, no stale results).
  useEffect(() => {
    if (!open) return undefined;

    if (debounced.length < MIN_QUERY) {
      setResults(null);
      setLoading(false);
      setError(null);
      return undefined;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    searchApi
      .query(debounced, { signal: controller.signal })
      .then((data) => {
        setResults(data);
        setActiveIndex(0);
      })
      .catch((err) => {
        // Ignore the deliberate cancel of a superseded request.
        if (err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError') return;
        setError(apiErrorMessage(err, 'Search failed. Please try again.'));
        setResults(null);
      })
      .finally(() => {
        // Only the current (non-aborted) request clears the spinner.
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [debounced, open]);

  // Flatten grouped results into an ordered list for keyboard navigation.
  const flat = useMemo(() => {
    if (!results) return [];
    const items = [];
    for (const group of GROUPS) {
      for (const item of results[group.key] || []) {
        items.push({ ...item, group: group.key });
      }
    }
    return items;
  }, [results]);

  const go = useCallback(
    (item) => {
      if (!item) return;
      close();
      navigate(item.to);
    },
    [close, navigate]
  );

  // Keep the highlighted row scrolled into view.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector(`[data-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const onInputKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (flat.length ? (i + 1) % flat.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (flat.length ? (i - 1 + flat.length) % flat.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(flat[activeIndex]);
    }
  };

  const showEmpty =
    !loading && !error && results && flat.length === 0 && debounced.length >= MIN_QUERY;

  const triggerClasses =
    variant === 'dark'
      ? 'border-slate-700 bg-slate-800/60 text-slate-300 hover:bg-slate-800'
      : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50';

  return (
    <>
      {/* Trigger — a compact button on mobile, a faux search field on wider screens. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-2 text-sm transition-colors lg:w-56 xl:w-64 ${triggerClasses}`}
        aria-label="Search"
      >
        <Search className="h-4 w-4 flex-shrink-0" />
        <span className="hidden flex-1 text-left lg:inline">Search…</span>
        <kbd className="ml-auto hidden items-center gap-0.5 rounded border border-current px-1.5 py-0.5 text-[10px] font-medium opacity-60 lg:inline-flex">
          {IS_MAC ? '⌘' : 'Ctrl'} K
        </kbd>
      </button>

      {open && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center px-2 pt-2 sm:px-4 sm:pt-[10vh]">
          <div className="absolute inset-0 bg-slate-900/50" onClick={close} />

          <div
            role="dialog"
            aria-modal="true"
            aria-label="Global search"
            className="relative flex max-h-[85dvh] w-full max-w-xl sm:max-h-[70vh] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
          >
            {/* Search input */}
            <div className="flex items-center gap-3 border-b border-slate-100 px-4">
              {loading ? (
                <Loader2 className="h-5 w-5 flex-shrink-0 animate-spin text-primary" />
              ) : (
                <Search className="h-5 w-5 flex-shrink-0 text-slate-400" />
              )}
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onInputKeyDown}
                placeholder="Search projects, drawings, buildings, assets…"
                className="h-14 flex-1 border-0 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-0"
                aria-label="Search query"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={close}
                className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 hover:bg-slate-50"
              >
                Esc
              </button>
            </div>

            {/* Results / states */}
            <div ref={listRef} className="min-h-[4rem] flex-1 overflow-y-auto p-2">
              {error ? (
                <p className="px-2 py-8 text-center text-sm text-red-600">{error}</p>
              ) : debounced.length < MIN_QUERY ? (
                <p className="px-2 py-8 text-center text-sm text-slate-400">
                  Type at least {MIN_QUERY} characters to search.
                </p>
              ) : showEmpty ? (
                <p className="px-2 py-8 text-center text-sm text-slate-500">No matching results.</p>
              ) : (
                GROUPS.map((group) => {
                  const items = results?.[group.key] || [];
                  if (items.length === 0) return null;
                  const GroupIcon = group.icon;
                  return (
                    <div key={group.key} className="mb-1">
                      <p className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        {group.label}
                      </p>
                      <ul>
                        {items.map((item) => {
                          const idx = flat.findIndex(
                            (f) => f.group === group.key && f.id === item.id
                          );
                          const active = idx === activeIndex;
                          return (
                            <li key={item.id}>
                              <button
                                type="button"
                                data-index={idx}
                                onClick={() => go(item)}
                                onMouseMove={() => setActiveIndex(idx)}
                                className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left ${
                                  active ? 'bg-slate-100' : 'hover:bg-slate-50'
                                }`}
                              >
                                <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
                                  <GroupIcon className="h-4 w-4" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-medium text-slate-900">
                                    {item.title}
                                  </span>
                                  {item.subtitle && (
                                    <span className="block truncate text-xs text-slate-500">
                                      {item.subtitle}
                                    </span>
                                  )}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

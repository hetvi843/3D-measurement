// ASC 3D Takeoff — breadcrumb trail derived from the current path.
//
// Builds "Home / Section / …" from the URL segments using SEGMENT_LABELS, linking every
// ancestor and rendering the final segment as plain text. UUID-looking segments fall back
// to a short id so detail routes still read sensibly.

import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronRight, Home } from 'lucide-react';
import { SEGMENT_LABELS } from '../../router/navigation';

function labelFor(segment) {
  if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment];
  // UUID → short form; otherwise Title Case the slug.
  if (/^[0-9a-f-]{8,}$/i.test(segment)) return `#${segment.slice(0, 8)}`;
  return segment
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function Breadcrumbs() {
  const { pathname } = useLocation();
  const segments = pathname.split('/').filter(Boolean);

  // Accumulate hrefs for each crumb.
  const crumbs = segments.map((seg, i) => ({
    label: labelFor(seg),
    href: '/' + segments.slice(0, i + 1).join('/'),
    last: i === segments.length - 1,
  }));

  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center text-sm text-slate-500">
      <Link
        to="/"
        className="flex shrink-0 items-center gap-1 text-slate-500 hover:text-slate-800"
      >
        <Home className="h-3.5 w-3.5" />
        <span className="sr-only sm:not-sr-only">Home</span>
      </Link>
      {crumbs.map((crumb) => (
        // Phones only have room for the current page: ancestors are hidden below `sm` (the
        // drawer + page "Back" links cover upward navigation), and the last crumb truncates.
        <span
          key={crumb.href}
          className={crumb.last ? 'flex min-w-0 items-center' : 'hidden shrink-0 items-center sm:flex'}
        >
          <ChevronRight className="mx-1.5 h-3.5 w-3.5 shrink-0 text-slate-300" />
          {crumb.last ? (
            <span className="truncate font-medium text-slate-800" title={crumb.label}>{crumb.label}</span>
          ) : (
            <Link to={crumb.href} className="hover:text-slate-800">
              {crumb.label}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}

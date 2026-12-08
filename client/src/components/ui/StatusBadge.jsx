import React from 'react';

// Maps the various backend status/priority enums to a consistent badge style.
// Falls back to neutral slate for anything unmapped so new enum values still render.
const STYLES = {
  // Building / company / generic
  ACTIVE: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  INACTIVE: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  DECOMMISSIONED: 'bg-slate-100 text-slate-500 ring-slate-400/20',
  // Company status
  SUSPENDED: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  // Asset status
  NEEDS_REPAIR: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  NEEDS_REPLACEMENT: 'bg-orange-50 text-orange-700 ring-orange-600/20',
  REPLACED: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  // Asset priority
  LOW: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  MEDIUM: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  HIGH: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  CRITICAL: 'bg-red-50 text-red-700 ring-red-600/20',
  // Assessment status
  DRAFT: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  IN_PROGRESS: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  COMPLETED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  ARCHIVED: 'bg-slate-100 text-slate-500 ring-slate-400/20',
  // Assessment report status (Draft → Final → Archived)
  FINAL: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
};

// Turn ENUM_TOKENS into "Enum tokens" for display.
function humanize(value) {
  if (!value) return '—';
  return value
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export default function StatusBadge({ value }) {
  if (!value) return <span className="text-slate-400">—</span>;
  const style = STYLES[value] ?? 'bg-slate-100 text-slate-600 ring-slate-500/20';
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${style}`}
    >
      {humanize(value)}
    </span>
  );
}

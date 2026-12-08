// ASC 3D Takeoff — Recent Activity timeline for a project.
//
// A chronological (newest-first) feed of what has happened inside a project — created,
// drawings uploaded/updated/deleted, rooms, measurements, and the assessments / reserve
// funds / reports of the project's buildings. Events are derived server-side from the
// live entities' timestamps (there is no audit-log table), so the feed stays accurate
// without any extra bookkeeping.
//
// Each row shows an icon, the event title, a short description, and both an absolute
// date/time and a relative label ("5 mins ago", "Yesterday"). Renders proper loading,
// error and empty states.

import React from 'react';
import {
  Activity,
  FolderPlus,
  FileUp,
  FilePen,
  FileX,
  LayoutGrid,
  Ruler,
  ClipboardList,
  PiggyBank,
  FileText,
} from 'lucide-react';
import LoadingState from '../ui/LoadingState';
import ErrorState from '../ui/ErrorState';
import { useApiResource } from '../../hooks/useApiResource';
import { projectsApi } from '../../services/resources';
import { relativeTime, formatDateTime } from '../../utils/time';

// type → { icon, tint } for the leading badge. Unknown types fall back to a neutral glyph.
const EVENT_STYLES = {
  project_created: { icon: FolderPlus, tint: 'bg-indigo-50 text-indigo-600' },
  drawing_uploaded: { icon: FileUp, tint: 'bg-sky-50 text-sky-600' },
  drawing_updated: { icon: FilePen, tint: 'bg-amber-50 text-amber-600' },
  drawing_deleted: { icon: FileX, tint: 'bg-red-50 text-red-600' },
  room_created: { icon: LayoutGrid, tint: 'bg-emerald-50 text-emerald-600' },
  measurement_added: { icon: Ruler, tint: 'bg-violet-50 text-violet-600' },
  assessment_created: { icon: ClipboardList, tint: 'bg-blue-50 text-blue-600' },
  reserve_fund_updated: { icon: PiggyBank, tint: 'bg-teal-50 text-teal-600' },
  report_generated: { icon: FileText, tint: 'bg-slate-100 text-slate-600' },
};

function eventStyle(type) {
  return EVENT_STYLES[type] || { icon: Activity, tint: 'bg-slate-100 text-slate-500' };
}

export default function ActivityTimeline({ projectId }) {
  const state = useApiResource(() => projectsApi.activity(projectId), [projectId]);
  const events = state.data || [];

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-2">
        <Activity className="h-4 w-4 text-slate-500" />
        <h2 className="text-sm font-semibold text-slate-900">Recent Activity</h2>
      </div>

      {state.loading ? (
        <LoadingState label="Loading activity…" />
      ) : state.error ? (
        <ErrorState
          error={state.error}
          onRetry={state.reload}
          title="Unable to load activity"
        />
      ) : events.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">No recent activity.</p>
      ) : (
        <ol className="relative space-y-1">
          {events.map((event, i) => {
            const { icon: Icon, tint } = eventStyle(event.type);
            const isLast = i === events.length - 1;
            return (
              <li key={event.id} className="relative flex gap-3 pb-4">
                {/* Connector line between badges (hidden on the last row). */}
                {!isLast && (
                  <span
                    className="absolute left-[15px] top-8 h-[calc(100%-1rem)] w-px bg-slate-100"
                    aria-hidden="true"
                  />
                )}
                <span
                  className={`relative z-10 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full ${tint}`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="text-sm font-medium text-slate-900">{event.title}</p>
                    <time
                      dateTime={event.timestamp}
                      title={formatDateTime(event.timestamp)}
                      className="text-xs text-slate-400"
                    >
                      {relativeTime(event.timestamp)}
                    </time>
                  </div>
                  {event.description && (
                    <p className="truncate text-sm text-slate-500">{event.description}</p>
                  )}
                  <p className="mt-0.5 text-xs text-slate-400">
                    {formatDateTime(event.timestamp)}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

import React from 'react';
import { Inbox } from 'lucide-react';

// Neutral empty-data placeholder. `icon` lets pages pass a domain-specific glyph.
export default function EmptyState({
  icon: Icon = Inbox,
  title = 'Nothing here yet',
  message = 'There is no data to display.',
  action = null,
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-16 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
        <Icon className="h-5 w-5" />
      </div>
      <div>
        <p className="text-sm font-medium text-slate-900">{title}</p>
        <p className="mt-1 max-w-sm text-sm text-slate-500">{message}</p>
      </div>
      {action}
    </div>
  );
}

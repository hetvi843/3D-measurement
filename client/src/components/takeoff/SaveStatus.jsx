// ASC 3D Takeoff — autosave status indicator.
//
// Compact pill that reflects the persistence state from useTakeoffSync: restoring,
// saving, saved, or a recoverable error with a Retry button. Pure presentational.

import React from 'react';
import { Loader2, Check, CloudOff, RefreshCw } from 'lucide-react';

export default function SaveStatus({ status, onRetry, className = '' }) {
  const base = `inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${className}`;

  if (status === 'loading') {
    return (
      <span className={`${base} bg-slate-100 text-slate-500`}>
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Restoring…
      </span>
    );
  }
  if (status === 'saving') {
    return (
      <span className={`${base} bg-slate-100 text-slate-500`}>
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Saving…
      </span>
    );
  }
  if (status === 'error') {
    return (
      <button
        type="button"
        onClick={onRetry}
        className={`${base} bg-red-50 text-red-600 hover:bg-red-100`}
        title="Saving failed — click to retry"
      >
        <CloudOff className="h-3.5 w-3.5" />
        Save failed
        <RefreshCw className="h-3 w-3" />
      </button>
    );
  }
  if (status === 'saved') {
    return (
      <span className={`${base} bg-emerald-50 text-emerald-600`}>
        <Check className="h-3.5 w-3.5" />
        Saved
      </span>
    );
  }
  return null;
}

import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { apiErrorMessage } from '../../utils/apiError';

// Error panel with an optional retry. Accepts either a raw error or a string message.
export default function ErrorState({ error, onRetry, title = 'Unable to load data' }) {
  const message =
    typeof error === 'string' ? error : apiErrorMessage(error);

  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-red-100 bg-red-50/60 py-16 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-red-100 text-red-600">
        <AlertTriangle className="h-5 w-5" />
      </div>
      <div>
        <p className="text-sm font-medium text-slate-900">{title}</p>
        <p className="mt-1 text-sm text-slate-500">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" />
          Try again
        </button>
      )}
    </div>
  );
}

import React from 'react';

// Standard page title block used at the top of every shell page.
export default function PageHeader({ title, description, actions, count }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-start sm:justify-between">
      {/* Title takes the remaining space but never less than 12rem; the actions take their
          natural width up to what's left and wrap onto more lines instead of overflowing. */}
      <div className="min-w-0 sm:min-w-[12rem] sm:flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 className="break-words text-lg font-semibold tracking-tight text-slate-900 sm:text-xl">
            {title}
          </h1>
          {count != null && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
              {count} total
            </span>
          )}
        </div>
        {description && (
          <p className="mt-1 text-sm text-slate-500">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          {actions}
        </div>
      )}
    </div>
  );
}

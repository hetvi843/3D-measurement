// ASC 3D Takeoff — standard list page scaffold.
//
// Wires together the pieces every resource list needs: a page header (with live total),
// an optional search box, the loading/error/empty states, the data table and pagination.
// Pages just supply the fetch state, columns and a few labels.

import React from 'react';
import { Search } from 'lucide-react';
import PageHeader from './PageHeader';
import LoadingState from './LoadingState';
import ErrorState from './ErrorState';
import EmptyState from './EmptyState';
import DataTable from './DataTable';
import Pagination from './Pagination';

export default function ListView({
  title,
  description,
  state, // useApiResource result; state.data === { data: [...], pagination }
  columns,
  keyField = 'id',
  search, // { value, onChange, onSubmit, placeholder }
  filters, // optional React node rendered next to search (e.g. a status <select>)
  sort, // optional { sortBy, sortOrder } — enables sortable headers
  onSort, // optional (sortKey) => void
  headerActions, // extra header controls (e.g. a "New" button)
  emptyIcon,
  emptyTitle = 'No records found',
  emptyMessage = 'There is nothing to display yet.',
  emptyAction,
  onPageChange,
}) {
  const rows = state.data?.data ?? [];
  const pagination = state.data?.pagination;

  return (
    <div>
      <PageHeader
        title={title}
        description={description}
        count={pagination?.total}
        actions={
          (search || filters || headerActions) && (
            <div className="list-toolbar flex flex-wrap items-center gap-2 sm:justify-end">
              {search && (
                <form onSubmit={search.onSubmit} className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={search.value}
                    onChange={search.onChange}
                    placeholder={search.placeholder || 'Search…'}
                    className="w-full rounded-md sm:w-56 border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </form>
              )}
              {filters}
              {headerActions}
            </div>
          )
        }
      />

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        {state.loading ? (
          <LoadingState />
        ) : state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={emptyIcon}
            title={emptyTitle}
            message={emptyMessage}
            action={emptyAction}
          />
        ) : (
          <>
            <DataTable
              columns={columns}
              rows={rows}
              keyField={keyField}
              sort={sort}
              onSort={onSort}
            />
            <Pagination pagination={pagination} onPageChange={onPageChange} />
          </>
        )}
      </div>
    </div>
  );
}

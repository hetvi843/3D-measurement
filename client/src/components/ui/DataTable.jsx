import React from 'react';
import { ArrowUp, ArrowDown, ChevronsUpDown } from 'lucide-react';

// Phone/tablet layout (< lg): a stacked card per row instead of a sideways-scrolling table. The first
// column becomes the card title; every other headed column becomes a label/value pair; columns
// with an empty header (row actions) sit in the card footer. A column can opt out of the card
// with `hideOnMobile: true`. Sortable columns are offered through a compact sort <select>.
function MobileCards({ columns, rows, keyField, sort, onSort }) {
  const [primary, ...rest] = columns.filter((c) => !c.hideOnMobile);
  const fields = rest.filter((c) => c.header);
  const actions = rest.filter((c) => !c.header);
  const sortCols = typeof onSort === 'function' ? columns.filter((c) => c.sortKey) : [];

  return (
    <div className="lg:hidden">
      {sortCols.length > 0 && (
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2.5 text-xs text-slate-500">
          <label htmlFor="mobile-sort" className="shrink-0 font-medium uppercase tracking-wide">
            Sort
          </label>
          <select
            id="mobile-sort"
            value={sort?.sortBy || ''}
            onChange={(e) => e.target.value && onSort(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-700"
          >
            {!sort?.sortBy && <option value="">Default</option>}
            {sortCols.map((c) => (
              <option key={c.sortKey} value={c.sortKey}>
                {c.header}
              </option>
            ))}
          </select>
          {sort?.sortBy && (
            <button
              type="button"
              onClick={() => onSort(sort.sortBy)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600"
              aria-label={`Sort ${sort.sortOrder === 'asc' ? 'descending' : 'ascending'}`}
            >
              {sort.sortOrder === 'asc' ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
            </button>
          )}
        </div>
      )}
      <ul className="divide-y divide-slate-100">
        {rows.map((row) => (
          <li key={row[keyField]} className="px-4 py-3.5">
            {primary && <div className="min-w-0 text-sm text-slate-700">{primary.render(row)}</div>}
            {fields.length > 0 && (
              <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                {fields.map((col, i) => (
                  <div key={col.header || i} className="min-w-0">
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                      {col.header}
                    </dt>
                    <dd className="mt-0.5 break-words text-slate-600">{col.render(row)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {actions.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                {actions.map((col, i) => (
                  <React.Fragment key={i}>{col.render(row)}</React.Fragment>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Minimal column-driven table. Each column:
//   { header, render(row), className?, align?, headerClassName?, sortKey?, hideOnMobile? }
// When a column has `sortKey` and the table receives `sort` + `onSort`, its header
// becomes a clickable sort toggle with a direction indicator.
export default function DataTable({ columns, rows, keyField = 'id', sort, onSort, mobileCards = true }) {
  const sortable = (col) => col.sortKey && typeof onSort === 'function';

  return (
    <>
    {mobileCards && <MobileCards columns={columns} rows={rows} keyField={keyField} sort={sort} onSort={onSort} />}
    <div className={`overflow-x-auto ${mobileCards ? 'hidden lg:block' : ''}`}>
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            {columns.map((col, i) => {
              const active = sort && col.sortKey && sort.sortBy === col.sortKey;
              const Arrow = !active
                ? ChevronsUpDown
                : sort.sortOrder === 'asc'
                  ? ArrowUp
                  : ArrowDown;
              return (
                <th
                  key={col.header || i}
                  className={`px-4 py-3 font-medium ${col.align === 'right' ? 'text-right' : ''} ${col.headerClassName || ''}`}
                >
                  {sortable(col) ? (
                    <button
                      type="button"
                      onClick={() => onSort(col.sortKey)}
                      className={`inline-flex items-center gap-1 uppercase tracking-wide transition-colors hover:text-slate-700 ${active ? 'text-slate-700' : ''} ${col.align === 'right' ? 'flex-row-reverse' : ''}`}
                      title={`Sort by ${col.header}`}
                    >
                      {col.header}
                      <Arrow
                        className={`h-3.5 w-3.5 ${active ? 'text-primary' : 'text-slate-400'}`}
                      />
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row[keyField]}
              className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70"
            >
              {columns.map((col, i) => (
                <td
                  key={i}
                  className={`px-4 py-3 text-slate-600 ${col.align === 'right' ? 'text-right' : ''} ${col.className || ''}`}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

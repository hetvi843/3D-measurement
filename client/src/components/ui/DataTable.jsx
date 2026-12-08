import React from 'react';
import { ArrowUp, ArrowDown, ChevronsUpDown } from 'lucide-react';

// Minimal column-driven table. Each column:
//   { header, render(row), className?, align?, headerClassName?, sortKey? }
// When a column has `sortKey` and the table receives `sort` + `onSort`, its header
// becomes a clickable sort toggle with a direction indicator.
export default function DataTable({ columns, rows, keyField = 'id', sort, onSort }) {
  const sortable = (col) => col.sortKey && typeof onSort === 'function';

  return (
    <div className="overflow-x-auto">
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
  );
}

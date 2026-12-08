// ASC 3D Takeoff — Buildings list (live, GET /buildings).
//
// Read view for everyone; create/edit/delete affordances appear for elevated roles,
// matching the backend requireRole gates (mutations: COMPANY_ADMIN | INSPECTOR; delete:
// COMPANY_ADMIN). The building name links to the detail page; a row actions column adds
// Edit/Delete. Delete runs through a confirmation dialog and refreshes the list.

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Plus, Pencil, Trash2 } from 'lucide-react';
import ListView from '../components/ui/ListView';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useListController } from '../hooks/useListController';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { buildingsApi } from '../services/resources';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'DECOMMISSIONED', label: 'Decommissioned' },
];

export default function Buildings() {
  const lc = useListController({ initialSort: { sortBy: 'name', sortOrder: 'asc' } });
  const state = useApiResource(() => buildingsApi.list(lc.params), lc.deps);
  const toast = useToast();
  const { user } = useAuth();

  const canCreate = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canEdit = canCreate;
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);
  const showActions = canEdit || canDelete;

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await buildingsApi.remove(toDelete.id);
      toast.success('Building deleted');
      setToDelete(null);
      state.reload();
    } catch (err) {
      toast.error(
        err?.response?.data?.error?.message || 'Could not delete the building'
      );
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      header: 'Building',
      sortKey: 'name',
      render: (b) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
            <Building2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <Link
              to={`/buildings/${b.id}`}
              className="font-medium text-slate-900 hover:text-primary hover:underline"
            >
              {b.name}
            </Link>
            <p className="text-xs text-slate-500">{b.code || '—'}</p>
          </div>
        </div>
      ),
    },
    {
      header: 'Location',
      render: (b) =>
        [b.city, b.region, b.country].filter(Boolean).join(', ') || '—',
    },
    { header: 'Year Built', sortKey: 'yearBuilt', render: (b) => b.yearBuilt ?? '—' },
    { header: 'Storeys', sortKey: 'storeys', render: (b) => b.storeys ?? '—' },
    { header: 'Status', sortKey: 'status', render: (b) => <StatusBadge value={b.status} /> },
  ];

  if (showActions) {
    columns.push({
      header: '',
      align: 'right',
      headerClassName: 'w-px',
      render: (b) => (
        <div className="flex items-center justify-end gap-1">
          {canEdit && (
            <Link
              to={`/buildings/${b.id}/edit`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Edit"
              aria-label={`Edit ${b.name}`}
            >
              <Pencil className="h-4 w-4" />
            </Link>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={() => setToDelete(b)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600"
              title="Delete"
              aria-label={`Delete ${b.name}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      ),
    });
  }

  const statusFilter = (
    <select
      value={lc.filters.status || ''}
      onChange={(e) => lc.setFilter('status', e.target.value)}
      aria-label="Filter by status"
      className="rounded-md border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring"
    >
      {STATUS_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );

  const newButton = canCreate && (
    <Link
      to="/buildings/new"
      className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
    >
      <Plus className="h-4 w-4" />
      New Building
    </Link>
  );

  return (
    <>
      <ListView
        title="Buildings"
        description="Properties in your assessment portfolio."
        state={state}
        columns={columns}
        onPageChange={lc.setPage}
        headerActions={newButton}
        sort={lc.sort}
        onSort={lc.toggleSort}
        filters={statusFilter}
        search={{
          value: lc.search,
          onChange: lc.onSearchChange,
          onSubmit: lc.onSearchSubmit,
          placeholder: 'Search name or code…',
        }}
        emptyIcon={Building2}
        emptyTitle="No buildings yet"
        emptyMessage="Buildings added to your company will appear here."
        emptyAction={
          canCreate ? (
            <Link
              to="/buildings/new"
              className="mt-1 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              New Building
            </Link>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete building?"
        message={
          toDelete
            ? `“${toDelete.name}” will be removed from your portfolio. This can’t be undone from the app.`
            : ''
        }
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setToDelete(null)}
      />
    </>
  );
}

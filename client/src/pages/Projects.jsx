// ASC 3D Takeoff — Projects list (live, GET /projects).
//
// Projects are the parent object of the workflow: every drawing, room, measurement,
// export, building and asset rolls up to a Project. Read view for everyone; create/edit/
// delete affordances appear for elevated roles, matching the backend requireRole gates
// (mutations: COMPANY_ADMIN | INSPECTOR; delete: COMPANY_ADMIN).

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { FolderKanban, Plus, Pencil, Trash2 } from 'lucide-react';
import ListView from '../components/ui/ListView';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useListController } from '../hooks/useListController';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { projectsApi } from '../services/resources';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'ARCHIVED', label: 'Archived' },
];

export default function Projects() {
  const lc = useListController({ initialSort: { sortBy: 'name', sortOrder: 'asc' } });
  const state = useApiResource(() => projectsApi.list(lc.params), lc.deps);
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
      await projectsApi.remove(toDelete.id);
      toast.success('Project deleted');
      setToDelete(null);
      state.reload();
    } catch (err) {
      toast.error(
        err?.response?.data?.error?.message || 'Could not delete the project'
      );
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      header: 'Project',
      sortKey: 'name',
      render: (p) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
            <FolderKanban className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <Link
              to={`/projects/${p.id}`}
              className="font-medium text-slate-900 hover:text-primary hover:underline"
            >
              {p.name}
            </Link>
            <p className="truncate text-xs text-slate-500">{p.description || '—'}</p>
          </div>
        </div>
      ),
    },
    { header: 'Status', sortKey: 'status', render: (p) => <StatusBadge value={p.status} /> },
    {
      header: 'Created',
      sortKey: 'createdAt',
      render: (p) =>
        p.createdAt ? new Date(p.createdAt).toLocaleDateString() : '—',
    },
  ];

  if (showActions) {
    columns.push({
      header: '',
      align: 'right',
      headerClassName: 'w-px',
      render: (p) => (
        <div className="flex items-center justify-end gap-1">
          {canEdit && (
            <Link
              to={`/projects/${p.id}/edit`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Edit"
              aria-label={`Edit ${p.name}`}
            >
              <Pencil className="h-4 w-4" />
            </Link>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={() => setToDelete(p)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600"
              title="Delete"
              aria-label={`Delete ${p.name}`}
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
      to="/projects/new"
      className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
    >
      <Plus className="h-4 w-4" />
      New Project
    </Link>
  );

  return (
    <>
      <ListView
        title="Projects"
        description="Every project in your workspace. Drawings, rooms, measurements, exports and assets belong to a project."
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
          placeholder: 'Search project name…',
        }}
        emptyIcon={FolderKanban}
        emptyTitle="No projects yet"
        emptyMessage="Projects you create will appear here."
        emptyAction={
          canCreate ? (
            <Link
              to="/projects/new"
              className="mt-1 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              New Project
            </Link>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete project?"
        message={
          toDelete
            ? `“${toDelete.name}” will be removed from your workspace. This can’t be undone from the app.`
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

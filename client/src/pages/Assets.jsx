// ASC 3D Takeoff — Assets list (live, GET /assets).
//
// Read view for everyone; create/edit/delete affordances appear for elevated roles, matching
// the backend requireRole gates (mutations: COMPANY_ADMIN | INSPECTOR; delete: COMPANY_ADMIN).
// Supports server-side search, building/category/status/priority filtering and pagination.
// The asset name links to the detail page; a row actions column adds Edit/Delete. Delete runs
// through a confirmation dialog and refreshes the list.

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Boxes, Plus, Pencil, Trash2 } from 'lucide-react';
import ListView from '../components/ui/ListView';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useListController } from '../hooks/useListController';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { assetsApi, assetLookupsApi, projectsApi } from '../services/resources';
import {
  ASSET_STATUSES,
  ASSET_PRIORITIES,
  humanizeEnum,
} from '../utils/assetForm';

const FILTER_SELECT =
  'rounded-md border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring';

export default function Assets() {
  const lc = useListController();
  const toast = useToast();
  const { user } = useAuth();

  const canCreate = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canEdit = canCreate;
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);
  const showActions = canEdit || canDelete;

  // Filter state (server-side). Changing any filter resets to page 1.
  const [filters, setFilters] = useState({
    projectId: '',
    categoryId: '',
    status: '',
    priority: '',
  });
  const onFilter = (key) => (e) => {
    const { value } = e.target;
    setFilters((f) => ({ ...f, [key]: value }));
    lc.setPage(1);
  };

  // Reference data for the filter dropdowns (configurable lookups + projects).
  const categoriesState = useApiResource(() => assetLookupsApi.list('categories'), []);
  const projectsState = useApiResource(() => projectsApi.list({ pageSize: 100, sortBy: 'name', sortOrder: 'asc' }), []);
  const categories = categoriesState.data ?? [];
  const projects = projectsState.data?.data ?? [];

  const activeFilters = Object.fromEntries(
    Object.entries(filters).filter(([, v]) => v !== '')
  );
  const params = { ...lc.params, ...activeFilters };
  const state = useApiResource(
    () => assetsApi.list(params),
    [...lc.deps, filters.projectId, filters.categoryId, filters.status, filters.priority]
  );

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await assetsApi.remove(toDelete.id);
      toast.success('Asset deleted');
      setToDelete(null);
      state.reload();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the asset');
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      header: 'Asset',
      render: (a) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
            <Boxes className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <Link
              to={`/assets/${a.id}`}
              className="font-medium text-slate-900 hover:text-primary hover:underline"
            >
              {a.name}
            </Link>
            <p className="text-xs text-slate-500">
              {[a.manufacturerName, a.modelNumber].filter(Boolean).join(' · ') || '—'}
            </p>
          </div>
        </div>
      ),
    },
    { header: 'Project', render: (a) => a.project?.name || '—' },
    { header: 'Category', render: (a) => a.category?.name || '—' },
    {
      header: 'Condition',
      render: (a) => (a.conditionRating != null ? `${a.conditionRating}/5` : '—'),
    },
    { header: 'Priority', render: (a) => <StatusBadge value={a.priority} /> },
    { header: 'Status', render: (a) => <StatusBadge value={a.status} /> },
  ];

  if (showActions) {
    columns.push({
      header: '',
      align: 'right',
      headerClassName: 'w-px',
      render: (a) => (
        <div className="flex items-center justify-end gap-1">
          {canEdit && (
            <Link
              to={`/assets/${a.id}/edit`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Edit"
              aria-label={`Edit ${a.name}`}
            >
              <Pencil className="h-4 w-4" />
            </Link>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={() => setToDelete(a)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600"
              title="Delete"
              aria-label={`Delete ${a.name}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      ),
    });
  }

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={filters.projectId}
        onChange={onFilter('projectId')}
        className={FILTER_SELECT}
        aria-label="Filter by project"
      >
        <option value="">All projects</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <select
        value={filters.categoryId}
        onChange={onFilter('categoryId')}
        className={FILTER_SELECT}
        aria-label="Filter by category"
      >
        <option value="">All categories</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <select
        value={filters.status}
        onChange={onFilter('status')}
        className={FILTER_SELECT}
        aria-label="Filter by status"
      >
        <option value="">All statuses</option>
        {ASSET_STATUSES.map((s) => (
          <option key={s} value={s}>
            {humanizeEnum(s)}
          </option>
        ))}
      </select>
      <select
        value={filters.priority}
        onChange={onFilter('priority')}
        className={FILTER_SELECT}
        aria-label="Filter by priority"
      >
        <option value="">All priorities</option>
        {ASSET_PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {humanizeEnum(p)}
          </option>
        ))}
      </select>
      {canCreate && (
        <Link
          to="/assets/new"
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" />
          New Asset
        </Link>
      )}
    </div>
  );

  return (
    <>
      <ListView
        title="Assets"
        description="Building components tracked across your portfolio."
        state={state}
        columns={columns}
        onPageChange={lc.setPage}
        headerActions={headerActions}
        search={{
          value: lc.search,
          onChange: lc.onSearchChange,
          onSubmit: lc.onSearchSubmit,
          placeholder: 'Search name, make, model, serial…',
        }}
        emptyIcon={Boxes}
        emptyTitle="No assets found"
        emptyMessage="Assets recorded in your projects will appear here."
        emptyAction={
          canCreate ? (
            <Link
              to="/assets/new"
              className="mt-1 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              New Asset
            </Link>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete asset?"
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

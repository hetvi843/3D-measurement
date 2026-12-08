// ASC 3D Takeoff — Assessments list (live, GET /assessments).
//
// Read view for everyone; create/edit/delete affordances appear for elevated roles, matching
// the backend requireRole gates (mutations: COMPANY_ADMIN | INSPECTOR; delete: COMPANY_ADMIN).
// Supports server-side search, building/status/type/year filtering and pagination. The title
// links to the detail page; a row actions column adds Edit/Delete. Delete runs through a
// confirmation dialog and refreshes the list. A "Compare history" link opens the long-term
// comparison view.

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, Plus, Pencil, Trash2, GitCompare } from 'lucide-react';
import ListView from '../components/ui/ListView';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useListController } from '../hooks/useListController';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { assessmentsApi, buildingsApi } from '../services/resources';
import { ASSESSMENT_STATUSES, ASSESSMENT_TYPES, humanizeEnum } from '../utils/assessmentForm';

const FILTER_SELECT =
  'rounded-md border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring';

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

export default function Assessments() {
  const lc = useListController();
  const toast = useToast();
  const { user } = useAuth();

  const canCreate = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canEdit = canCreate;
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);
  const showActions = canEdit || canDelete;

  const [filters, setFilters] = useState({ buildingId: '', status: '', assessmentType: '' });
  const onFilter = (key) => (e) => {
    const { value } = e.target;
    setFilters((f) => ({ ...f, [key]: value }));
    lc.setPage(1);
  };

  const buildingsState = useApiResource(() => buildingsApi.list({ pageSize: 100 }), []);
  const buildings = buildingsState.data?.data ?? [];

  const activeFilters = Object.fromEntries(
    Object.entries(filters).filter(([, v]) => v !== '')
  );
  const params = { ...lc.params, ...activeFilters };
  const state = useApiResource(
    () => assessmentsApi.list(params),
    [...lc.deps, filters.buildingId, filters.status, filters.assessmentType]
  );

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const titleOf = (a) => a.title || `Assessment ${a.assessmentYear ?? ''}`;

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await assessmentsApi.remove(toDelete.id);
      toast.success('Assessment deleted');
      setToDelete(null);
      state.reload();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the assessment');
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      header: 'Assessment',
      render: (a) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
            <ClipboardList className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <Link
              to={`/assessments/${a.id}`}
              className="font-medium text-slate-900 hover:text-primary hover:underline"
            >
              {titleOf(a)}
            </Link>
            <p className="text-xs text-slate-500">{a.building?.name || '—'}</p>
          </div>
        </div>
      ),
    },
    { header: 'Year', render: (a) => a.assessmentYear ?? '—' },
    { header: 'Type', render: (a) => (a.assessmentType ? humanizeEnum(a.assessmentType) : '—') },
    { header: 'Date', render: (a) => formatDate(a.assessmentDate) },
    {
      header: 'Condition',
      render: (a) => (a.overallCondition != null ? `${a.overallCondition}/5` : '—'),
    },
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
              to={`/assessments/${a.id}/edit`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Edit"
              aria-label={`Edit ${titleOf(a)}`}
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
              aria-label={`Delete ${titleOf(a)}`}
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
        value={filters.buildingId}
        onChange={onFilter('buildingId')}
        className={FILTER_SELECT}
        aria-label="Filter by building"
      >
        <option value="">All buildings</option>
        {buildings.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
            {b.project ? ` — ${b.project.name}` : ''}
            {b.code ? ` (${b.code})` : ''}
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
        {ASSESSMENT_STATUSES.map((s) => (
          <option key={s} value={s}>
            {humanizeEnum(s)}
          </option>
        ))}
      </select>
      <select
        value={filters.assessmentType}
        onChange={onFilter('assessmentType')}
        className={FILTER_SELECT}
        aria-label="Filter by type"
      >
        <option value="">All types</option>
        {ASSESSMENT_TYPES.map((t) => (
          <option key={t} value={t}>
            {humanizeEnum(t)}
          </option>
        ))}
      </select>
      <Link
        to="/assessments/comparison"
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        <GitCompare className="h-4 w-4" />
        Compare
      </Link>
      {canCreate && (
        <Link
          to="/assessments/new"
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" />
          New Assessment
        </Link>
      )}
    </div>
  );

  return (
    <>
      <ListView
        title="Assessments"
        description="Condition assessments and inspection records."
        state={state}
        columns={columns}
        onPageChange={lc.setPage}
        headerActions={headerActions}
        search={{
          value: lc.search,
          onChange: lc.onSearchChange,
          onSubmit: lc.onSearchSubmit,
          placeholder: 'Search title or summary…',
        }}
        emptyIcon={ClipboardList}
        emptyTitle="No assessments found"
        emptyMessage="Assessments created for your buildings will appear here."
        emptyAction={
          canCreate ? (
            <Link
              to="/assessments/new"
              className="mt-1 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              New Assessment
            </Link>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete assessment?"
        message={
          toDelete
            ? `“${titleOf(toDelete)}” will be removed from your portfolio. This can’t be undone from the app.`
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

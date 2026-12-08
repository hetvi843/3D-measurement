// ASC 3D Takeoff — Reserve Fund plans list (live, GET /reserve-funds).
//
// Read view for everyone; create/edit/delete affordances appear for elevated roles, matching
// the backend requireRole gates (mutations: COMPANY_ADMIN | INSPECTOR; delete: COMPANY_ADMIN).
// Supports server-side search + building filtering + pagination. The plan name links to the
// detail page (forecast + line-item editor).

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { PiggyBank, Plus, Pencil, Trash2 } from 'lucide-react';
import ListView from '../components/ui/ListView';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useListController } from '../hooks/useListController';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { reserveFundsApi, buildingsApi } from '../services/resources';
import { formatMoney } from '../utils/reserveFundForm';

const FILTER_SELECT =
  'rounded-md border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring';

export default function ReserveFunds() {
  const lc = useListController();
  const toast = useToast();
  const { user } = useAuth();

  const canCreate = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);
  const showActions = canCreate || canDelete;

  const [buildingId, setBuildingId] = useState('');
  const buildingsState = useApiResource(() => buildingsApi.list({ pageSize: 100 }), []);
  const buildings = buildingsState.data?.data ?? [];

  const params = { ...lc.params, ...(buildingId ? { buildingId } : {}) };
  const state = useApiResource(() => reserveFundsApi.list(params), [...lc.deps, buildingId]);

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await reserveFundsApi.remove(toDelete.id);
      toast.success('Plan deleted');
      setToDelete(null);
      state.reload();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the plan');
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      header: 'Plan',
      render: (p) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
            <PiggyBank className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <Link
              to={`/reserve-funds/${p.id}`}
              className="font-medium text-slate-900 hover:text-primary hover:underline"
            >
              {p.name}
            </Link>
            <p className="text-xs text-slate-500">{p.building?.name || '—'}</p>
          </div>
        </div>
      ),
    },
    { header: 'Start Year', render: (p) => p.planStartYear ?? '—' },
    { header: 'Horizon', render: (p) => (p.horizonYears ? `${p.horizonYears} yrs` : '—') },
    {
      header: 'Opening Balance',
      align: 'right',
      render: (p) => formatMoney(p.openingBalance),
    },
    { header: 'Items', align: 'right', render: (p) => p.itemCount ?? 0 },
  ];

  if (showActions) {
    columns.push({
      header: '',
      align: 'right',
      headerClassName: 'w-px',
      render: (p) => (
        <div className="flex items-center justify-end gap-1">
          {canCreate && (
            <Link
              to={`/reserve-funds/${p.id}/edit`}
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

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={buildingId}
        onChange={(e) => {
          setBuildingId(e.target.value);
          lc.setPage(1);
        }}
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
      {canCreate && (
        <Link
          to="/reserve-funds/new"
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" />
          New Plan
        </Link>
      )}
    </div>
  );

  return (
    <>
      <ListView
        title="Reserve Funds"
        description="Long-term capital funding plans and forecasts."
        state={state}
        columns={columns}
        onPageChange={lc.setPage}
        headerActions={headerActions}
        search={{
          value: lc.search,
          onChange: lc.onSearchChange,
          onSubmit: lc.onSearchSubmit,
          placeholder: 'Search plans…',
        }}
        emptyIcon={PiggyBank}
        emptyTitle="No reserve fund plans yet"
        emptyMessage="Funding plans created for your buildings will appear here."
        emptyAction={
          canCreate ? (
            <Link
              to="/reserve-funds/new"
              className="mt-1 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              New Plan
            </Link>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete reserve fund plan?"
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

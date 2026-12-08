// ASC 3D Takeoff — Company Management list (Settings → Company Management, GET /companies).
//
// SUPER_ADMIN only (route-gated + API-gated). Companies are the tenant root: a super admin
// creates/edits/suspends/deletes the tenants that users belong to. Reuses the shared
// ListView / DataTable / Pagination / filter components — same scaffolding as Users.

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Plus, Pencil, Power, Trash2 } from 'lucide-react';
import ListView from '../components/ui/ListView';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useListController } from '../hooks/useListController';
import { useToast } from '../context/ToastContext';
import { companiesApi } from '../services/resources';

const STATUS_FILTER_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'INACTIVE', label: 'Inactive' },
];

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function Companies() {
  const lc = useListController({ initialSort: { sortBy: 'name', sortOrder: 'asc' } });
  const state = useApiResource(() => companiesApi.listPaged(lc.params), lc.deps);
  const toast = useToast();

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [toToggle, setToToggle] = useState(null); // company pending activate/deactivate
  const [toggling, setToggling] = useState(false);

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await companiesApi.remove(toDelete.id);
      toast.success('Company deleted');
      setToDelete(null);
      state.reload();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the company');
    } finally {
      setDeleting(false);
    }
  };

  const handleToggle = async () => {
    if (!toToggle) return;
    setToggling(true);
    const nextStatus = toToggle.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await companiesApi.setStatus(toToggle.id, nextStatus);
      toast.success(nextStatus === 'ACTIVE' ? 'Company activated' : 'Company deactivated');
      setToToggle(null);
      state.reload();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not update the company status');
    } finally {
      setToggling(false);
    }
  };

  const columns = [
    {
      header: 'Company',
      sortKey: 'name',
      render: (c) => (
        <Link
          to={`/settings/companies/${c.id}/edit`}
          className="font-medium text-slate-900 hover:text-primary hover:underline"
        >
          {c.name}
        </Link>
      ),
    },
    { header: 'Slug', sortKey: 'slug', render: (c) => <span className="text-slate-600">{c.slug}</span> },
    {
      header: 'Users',
      render: (c) => <span className="text-slate-600">{c.userCount ?? '—'}</span>,
    },
    {
      header: 'Status',
      sortKey: 'status',
      render: (c) => <StatusBadge value={c.status} />,
    },
    { header: 'Created', sortKey: 'createdAt', render: (c) => formatDate(c.createdAt) },
    {
      header: '',
      align: 'right',
      headerClassName: 'w-px',
      render: (c) => {
        const isActive = c.status === 'ACTIVE';
        return (
          <div className="flex items-center justify-end gap-1">
            <Link
              to={`/settings/companies/${c.id}/edit`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Edit"
              aria-label={`Edit ${c.name}`}
            >
              <Pencil className="h-4 w-4" />
            </Link>
            <button
              type="button"
              onClick={() => setToToggle(c)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title={isActive ? 'Deactivate' : 'Activate'}
              aria-label={`${isActive ? 'Deactivate' : 'Activate'} ${c.name}`}
            >
              <Power className={`h-4 w-4 ${isActive ? '' : 'text-emerald-600'}`} />
            </button>
            <button
              type="button"
              onClick={() => setToDelete(c)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600"
              title="Delete"
              aria-label={`Delete ${c.name}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        );
      },
    },
  ];

  const filters = (
    <select
      value={lc.filters.status || ''}
      onChange={(e) => lc.setFilter('status', e.target.value)}
      aria-label="Filter by status"
      className="rounded-md border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring"
    >
      {STATUS_FILTER_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );

  const newButton = (
    <Link
      to="/settings/companies/new"
      className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
    >
      <Plus className="h-4 w-4" />
      New Company
    </Link>
  );

  return (
    <>
      <ListView
        title="Company Management"
        description="Create and manage the companies (tenants) whose users can access the platform."
        state={state}
        columns={columns}
        onPageChange={lc.setPage}
        headerActions={newButton}
        sort={lc.sort}
        onSort={lc.toggleSort}
        filters={filters}
        search={{
          value: lc.search,
          onChange: lc.onSearchChange,
          onSubmit: lc.onSearchSubmit,
          placeholder: 'Search name or slug…',
        }}
        emptyIcon={Building2}
        emptyTitle="No companies found"
        emptyMessage="Companies you create will appear here."
        emptyAction={
          <Link
            to="/settings/companies/new"
            className="mt-1 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            New Company
          </Link>
        }
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete company?"
        message={
          toDelete
            ? `“${toDelete.name}” will be removed from the platform. This can’t be undone from the app. Companies that still have users can’t be deleted.`
            : ''
        }
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        busy={deleting}
        destructive
        onConfirm={handleDelete}
        onCancel={() => setToDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(toToggle)}
        destructive={toToggle?.status === 'ACTIVE'}
        title={toToggle?.status === 'ACTIVE' ? 'Deactivate company?' : 'Activate company?'}
        message={
          toToggle
            ? toToggle.status === 'ACTIVE'
              ? `“${toToggle.name}” will be marked inactive. Its users remain but the company is flagged as not active.`
              : `“${toToggle.name}” will be marked active again.`
            : ''
        }
        confirmLabel={toggling ? 'Saving…' : toToggle?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        busy={toggling}
        onConfirm={handleToggle}
        onCancel={() => setToToggle(null)}
      />
    </>
  );
}

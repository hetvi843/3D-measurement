// ASC 3D Takeoff — User Management list (Settings → User Management, GET /users).
//
// Read view for admins + inspectors; create/edit/reset/status/delete affordances appear for
// COMPANY_ADMIN (and SUPER_ADMIN, who passes every gate) — matching the backend requireRole
// gates. A SUPER_ADMIN sees every company's users and can narrow by company. Reuses the
// shared ListView / DataTable / Pagination / filter components.

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Users as UsersIcon, Plus, Pencil, KeyRound, Power, Trash2 } from 'lucide-react';
import ListView from '../components/ui/ListView';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import ResetPasswordDialog from '../components/users/ResetPasswordDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useListController } from '../hooks/useListController';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole, fullName, roleLabel } from '../utils/user';
import { usersApi, companiesApi } from '../services/resources';
import { USER_ROLES } from '../utils/userForm';

const ROLE_FILTER_OPTIONS = [
  { value: '', label: 'All roles' },
  ...USER_ROLES.map((r) => ({ value: r, label: roleLabel(r) })),
];

const STATUS_FILTER_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

const ROLE_BADGE = {
  SUPER_ADMIN: 'bg-violet-50 text-violet-700 ring-violet-600/20',
  COMPANY_ADMIN: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  INSPECTOR: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  VIEWER: 'bg-slate-100 text-slate-600 ring-slate-500/20',
};

function RoleBadge({ role }) {
  const style = ROLE_BADGE[role] ?? ROLE_BADGE.VIEWER;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${style}`}>
      {roleLabel(role)}
    </span>
  );
}

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function Users() {
  const { user: currentUser } = useAuth();
  const isSuper = currentUser?.role === 'SUPER_ADMIN';
  const canManage = hasRole(currentUser, ['COMPANY_ADMIN']); // mutations (super admin passes)

  const lc = useListController({ initialSort: { sortBy: 'createdAt', sortOrder: 'desc' } });
  const state = useApiResource(() => usersApi.list(lc.params), lc.deps);
  const toast = useToast();

  // Company list powers the SUPER_ADMIN company filter.
  const companies = useApiResource(
    () => (isSuper ? companiesApi.list() : Promise.resolve([])),
    [isSuper]
  );

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [toToggle, setToToggle] = useState(null); // user pending activate/deactivate
  const [toggling, setToggling] = useState(false);
  const [resetUser, setResetUser] = useState(null);

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await usersApi.remove(toDelete.id);
      toast.success('User deleted');
      setToDelete(null);
      state.reload();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the user');
    } finally {
      setDeleting(false);
    }
  };

  const handleToggle = async () => {
    if (!toToggle) return;
    setToggling(true);
    try {
      await usersApi.setStatus(toToggle.id, !toToggle.isActive);
      toast.success(toToggle.isActive ? 'User deactivated' : 'User activated');
      setToToggle(null);
      state.reload();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not update the user status');
    } finally {
      setToggling(false);
    }
  };

  const columns = [
    {
      header: 'Name',
      sortKey: 'firstName',
      render: (u) => (
        <div className="min-w-0">
          <Link
            to={`/settings/users/${u.id}`}
            className="font-medium text-slate-900 hover:text-primary hover:underline"
          >
            {fullName(u)}
          </Link>
          {u.id === currentUser?.id && (
            <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
              You
            </span>
          )}
        </div>
      ),
    },
    { header: 'Email', sortKey: 'email', render: (u) => <span className="text-slate-600">{u.email}</span> },
    { header: 'Role', sortKey: 'role', render: (u) => <RoleBadge role={u.role} /> },
    { header: 'Company', render: (u) => u.company?.name || (u.role === 'SUPER_ADMIN' ? '— (platform)' : '—') },
    {
      header: 'Status',
      sortKey: 'isActive',
      render: (u) => <StatusBadge value={u.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
    { header: 'Last Login', sortKey: 'lastLoginAt', render: (u) => formatDate(u.lastLoginAt) },
    { header: 'Created', sortKey: 'createdAt', render: (u) => formatDate(u.createdAt) },
  ];

  if (canManage) {
    columns.push({
      header: '',
      align: 'right',
      headerClassName: 'w-px',
      render: (u) => {
        const isSelf = u.id === currentUser?.id;
        return (
          <div className="flex items-center justify-end gap-1">
            <Link
              to={`/settings/users/${u.id}/edit`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Edit"
              aria-label={`Edit ${fullName(u)}`}
            >
              <Pencil className="h-4 w-4" />
            </Link>
            <button
              type="button"
              onClick={() => setResetUser(u)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Reset password"
              aria-label={`Reset password for ${fullName(u)}`}
            >
              <KeyRound className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setToToggle(u)}
              disabled={isSelf}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              title={isSelf ? 'You can’t change your own status' : u.isActive ? 'Deactivate' : 'Activate'}
              aria-label={`${u.isActive ? 'Deactivate' : 'Activate'} ${fullName(u)}`}
            >
              <Power className={`h-4 w-4 ${u.isActive ? '' : 'text-emerald-600'}`} />
            </button>
            <button
              type="button"
              onClick={() => setToDelete(u)}
              disabled={isSelf}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
              title={isSelf ? 'You can’t delete your own account' : 'Delete'}
              aria-label={`Delete ${fullName(u)}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        );
      },
    });
  }

  const filters = (
    <>
      <select
        value={lc.filters.role || ''}
        onChange={(e) => lc.setFilter('role', e.target.value)}
        aria-label="Filter by role"
        className="rounded-md border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring"
      >
        {ROLE_FILTER_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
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
      {isSuper && (
        <select
          value={lc.filters.companyId || ''}
          onChange={(e) => lc.setFilter('companyId', e.target.value)}
          aria-label="Filter by company"
          className="rounded-md border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="">All companies</option>
          {(companies.data || []).map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      )}
    </>
  );

  const newButton = canManage && (
    <Link
      to="/settings/users/new"
      className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
    >
      <Plus className="h-4 w-4" />
      New User
    </Link>
  );

  return (
    <>
      <ListView
        title="User Management"
        description="Manage the people who can access this workspace."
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
          placeholder: 'Search name or email…',
        }}
        emptyIcon={UsersIcon}
        emptyTitle="No users found"
        emptyMessage="Users with access to this workspace will appear here."
        emptyAction={
          canManage ? (
            <Link
              to="/settings/users/new"
              className="mt-1 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              New User
            </Link>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete user?"
        message={
          toDelete
            ? `“${fullName(toDelete)}” will lose access and be removed from the user list. This can’t be undone from the app.`
            : ''
        }
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setToDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(toToggle)}
        destructive={toToggle?.isActive}
        title={toToggle?.isActive ? 'Deactivate user?' : 'Activate user?'}
        message={
          toToggle
            ? toToggle.isActive
              ? `“${fullName(toToggle)}” will be signed out and blocked from signing in until reactivated.`
              : `“${fullName(toToggle)}” will be able to sign in again.`
            : ''
        }
        confirmLabel={toggling ? 'Saving…' : toToggle?.isActive ? 'Deactivate' : 'Activate'}
        busy={toggling}
        onConfirm={handleToggle}
        onCancel={() => setToToggle(null)}
      />

      <ResetPasswordDialog
        open={Boolean(resetUser)}
        user={resetUser}
        onClose={() => setResetUser(null)}
      />
    </>
  );
}

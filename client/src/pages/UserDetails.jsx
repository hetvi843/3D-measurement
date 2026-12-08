// ASC 3D Takeoff — User detail view (GET /users/:id).
//
// Read view of one user with admin affordances (edit / reset password) matching the backend
// gates. Reachable from the User Management list. Reuses the shared loading/error states.

import React, { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, Pencil, KeyRound, Mail, Phone, Building2, Clock } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import StatusBadge from '../components/ui/StatusBadge';
import ResetPasswordDialog from '../components/users/ResetPasswordDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useAuth } from '../context/AuthContext';
import { hasRole, fullName, roleLabel, initials } from '../utils/user';
import { usersApi } from '../services/resources';

function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function InfoRow({ icon: Icon, label, children }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-slate-100 py-3 last:border-0">
      <span className="flex items-center gap-2 text-sm text-slate-500">
        {Icon && <Icon className="h-4 w-4 text-slate-400" />}
        {label}
      </span>
      <span className="text-right text-sm font-medium text-slate-900">{children}</span>
    </div>
  );
}

export default function UserDetails() {
  const { id } = useParams();
  const { user: actor } = useAuth();
  const canManage = hasRole(actor, ['COMPANY_ADMIN']);
  const state = useApiResource(() => usersApi.get(id), [id]);
  const [resetOpen, setResetOpen] = useState(false);

  const user = state.data;

  return (
    <div className="mx-auto max-w-3xl">
      <Link
        to="/settings/users"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to users
      </Link>

      {state.loading ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading user…" />
        </div>
      ) : state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} />
      ) : (
        <>
          <PageHeader
            title={fullName(user)}
            description={roleLabel(user.role)}
            actions={
              canManage && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setResetOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <KeyRound className="h-4 w-4" />
                    Reset password
                  </button>
                  <Link
                    to={`/settings/users/${user.id}/edit`}
                    className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
                  >
                    <Pencil className="h-4 w-4" />
                    Edit
                  </Link>
                </div>
              )
            }
          />

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-lg font-semibold text-primary">
                {initials(user)}
              </div>
              <div>
                <p className="text-base font-semibold text-slate-900">{fullName(user)}</p>
                <StatusBadge value={user.isActive ? 'ACTIVE' : 'INACTIVE'} />
              </div>
            </div>

            <InfoRow icon={Mail} label="Email">{user.email}</InfoRow>
            <InfoRow icon={Phone} label="Phone">{user.phone || '—'}</InfoRow>
            <InfoRow icon={Building2} label="Company">
              {user.company?.name || (user.role === 'SUPER_ADMIN' ? 'Platform (no company)' : '—')}
            </InfoRow>
            <InfoRow label="Role">{roleLabel(user.role)}</InfoRow>
            <InfoRow icon={Clock} label="Last login">{formatDateTime(user.lastLoginAt)}</InfoRow>
            <InfoRow icon={Clock} label="Created">{formatDateTime(user.createdAt)}</InfoRow>
          </section>

          <ResetPasswordDialog open={resetOpen} user={user} onClose={() => setResetOpen(false)} />
        </>
      )}
    </div>
  );
}

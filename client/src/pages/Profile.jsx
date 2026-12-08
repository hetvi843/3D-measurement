// ASC 3D Takeoff — Profile (Settings → Profile). Shows the signed-in user's real account
// details from the auth context, with a shortcut to change their password. Read-only: user
// details are managed by an administrator in User Management.

import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, KeyRound, ChevronRight } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import { useAuth } from '../context/AuthContext';
import { fullName, roleLabel, initials } from '../utils/user';

function Field({ label, value }) {
  return (
    <div className="flex items-center justify-between border-b border-slate-100 py-3 last:border-0">
      <span className="text-sm text-slate-500">{label}</span>
      <span className="text-sm font-medium text-slate-900">{value || '—'}</span>
    </div>
  );
}

export default function Profile() {
  const { user } = useAuth();

  return (
    <div className="mx-auto max-w-2xl">
      <Link
        to="/settings"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to settings
      </Link>

      <PageHeader title="Profile" description="Your account details." />

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-base font-semibold text-primary">
            {initials(user)}
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">{fullName(user)}</p>
            <p className="text-xs text-slate-500">{roleLabel(user?.role)}</p>
          </div>
        </div>
        <Field label="First name" value={user?.firstName} />
        <Field label="Last name" value={user?.lastName} />
        <Field label="Email" value={user?.email} />
        <Field label="Role" value={roleLabel(user?.role)} />
      </section>

      <Link
        to="/settings/security"
        className="group mt-6 flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-colors hover:border-primary/40 hover:bg-slate-50"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Change password</h2>
            <p className="mt-1 text-sm text-slate-500">
              Update the password you use to sign in.
            </p>
          </div>
        </div>
        <ChevronRight className="h-5 w-5 flex-shrink-0 text-slate-300 transition-colors group-hover:text-primary" />
      </Link>
    </div>
  );
}

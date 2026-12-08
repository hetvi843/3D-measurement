// ASC 3D Takeoff — 403 / insufficient-role screen.
//
// Shown by the RequireRole guard when an authenticated user lacks the role required for
// a gated area (e.g. Settings). Distinct from the login screen (for *un*authenticated
// users). Renders inside the AppShell, so it keeps the sidebar + breadcrumbs.

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fullName, roleLabel } from '../utils/user';

export default function Unauthorized() {
  const { user } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-slate-900">Access denied</h1>
        <p className="mt-2 text-sm text-slate-500">
          You don’t have permission to view this area.
          {user && (
            <>
              {' '}
              You’re signed in as{' '}
              <span className="font-medium text-slate-700">{fullName(user)}</span> (
              {roleLabel(user.role)}).
            </>
          )}
        </p>

        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Go back
          </button>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Go to dashboard
          </button>
        </div>
      </div>
    </div>
  );
}

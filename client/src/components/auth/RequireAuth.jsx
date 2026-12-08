// ASC 3D Takeoff — authentication route guard.
//
// Used as a layout route element: renders the child routes (<Outlet/>) only for a
// signed-in user. While the session is being restored it shows a spinner; otherwise it
// redirects to /login, remembering where the user was headed so login can send them back.

import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import TenantGate from '../tenant/TenantGate';

function FullScreenLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100">
      <div className="flex flex-col items-center gap-3 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        <p className="text-sm">Restoring your session…</p>
      </div>
    </div>
  );
}

export default function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <FullScreenLoader />;
  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  // Tenant bootstrap: for a SUPER_ADMIN, resolve/select the active company before any
  // tenant-scoped route renders. Ordinary users pass straight through.
  return (
    <TenantGate>
      <Outlet />
    </TenantGate>
  );
}

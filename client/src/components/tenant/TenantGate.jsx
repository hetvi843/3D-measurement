// ASC 3D Takeoff — tenant bootstrap gate.
//
// Wraps the authenticated area. For a SUPER_ADMIN (who has no owning company) it resolves
// which company to act within before any tenant-scoped action can run:
//   • fetch the companies the super admin can see (GET /api/companies)
//   • exactly one  → auto-select it
//   • a valid previously-selected company (localStorage) → keep it
//   • more than one → show the CompanySelector (must choose)
//   • zero          → empty state (tenant actions are blocked)
// Ordinary users are never gated — their company comes from their token.
//
// The selection lives in useTenantStore, which keeps httpClient's X-Company-Id in sync, so
// once we render `children` every request is correctly scoped automatically.

import React, { useEffect, useState } from 'react';
import { Loader2, AlertTriangle, Building2, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import useTenantStore from '../../store/useTenantStore';
import { companiesApi } from '../../services/resources';
import CompanySelector from './CompanySelector';

function Centered({ children }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-6">
      <div className="w-full max-w-md text-center">{children}</div>
    </div>
  );
}

export default function TenantGate({ children }) {
  const { user } = useAuth();
  const status = useTenantStore((s) => s.status);
  const [reloadKey, setReloadKey] = useState(0);

  const isSuper = user?.role === 'SUPER_ADMIN';

  useEffect(() => {
    if (!user) return undefined;
    const store = useTenantStore.getState();

    // Ordinary users: company comes from the JWT. Clear any selection/header and proceed.
    if (!isSuper) {
      store.reset();
      return undefined;
    }

    let cancelled = false;
    store.setStatus('loading');
    companiesApi
      .list()
      .then((companies) => {
        if (cancelled) return;
        const s = useTenantStore.getState();
        s.setCompanies(companies);
        const persisted = s.selectedCompanyId;
        const validPersisted = persisted && companies.some((c) => c.id === persisted);
        if (validPersisted) s.selectCompany(persisted);
        else if (companies.length === 1) s.selectCompany(companies[0].id);
        else if (companies.length > 1) s.setStatus('needs-selection');
        else s.setStatus('empty');
      })
      .catch(() => {
        if (!cancelled) useTenantStore.getState().setError('Could not load companies');
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, isSuper, reloadKey]);

  // Ordinary users (and not-yet-authenticated transitions) are never gated.
  if (!isSuper) return children;

  if (status === 'idle' || status === 'loading') {
    return (
      <Centered>
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" />
        <p className="mt-3 text-sm text-slate-500">Preparing your workspace…</p>
      </Centered>
    );
  }

  if (status === 'error') {
    return (
      <Centered>
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold text-slate-900">Couldn’t load companies</h1>
        <p className="mt-1 text-sm text-slate-500">
          We couldn’t determine which company to work in. Check your connection and try again.
        </p>
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          className="mt-4 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          <RefreshCw className="h-4 w-4" />
          Try again
        </button>
      </Centered>
    );
  }

  if (status === 'empty') {
    return (
      <Centered>
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-200 text-slate-500">
          <Building2 className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold text-slate-900">No companies yet</h1>
        <p className="mt-1 text-sm text-slate-500">
          There are no companies in the system. Create a company before working with
          projects, drawings or any other tenant data.
        </p>
      </Centered>
    );
  }

  if (status === 'needs-selection') {
    return <CompanySelector />;
  }

  return children;
}

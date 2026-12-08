// ASC 3D Takeoff — company selection screen (SUPER_ADMIN, multiple companies).
//
// Full-screen chooser shown by TenantGate when a super admin can see more than one company
// and hasn't picked one yet. Selecting a company stores it (useTenantStore → localStorage +
// httpClient X-Company-Id) and unblocks the app.

import React from 'react';
import { Building2, ChevronRight } from 'lucide-react';
import useTenantStore from '../../store/useTenantStore';

export default function CompanySelector() {
  const companies = useTenantStore((s) => s.companies);
  const selectCompany = useTenantStore((s) => s.selectCompany);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-6 py-12">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Building2 className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Select a company</h1>
          <p className="mt-1 text-sm text-slate-500">
            You have access to multiple companies. Choose the one you want to work in.
          </p>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <ul className="divide-y divide-slate-100">
            {companies.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => selectCompany(c.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-slate-50"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
                      <Building2 className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">{c.name}</p>
                      <p className="truncate text-xs text-slate-500">{c.slug}</p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-400" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

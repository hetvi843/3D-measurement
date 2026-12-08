// ASC 3D Takeoff — active-company switcher for the top bar (SUPER_ADMIN only).
//
// Shows the company the super admin is currently acting within and, when more than one is
// available, a dropdown to switch. Switching updates the selection (useTenantStore →
// localStorage + httpClient X-Company-Id) and reloads so all loaded data reflects the new
// tenant cleanly. Hidden for ordinary users (their company is fixed by their token).

import React, { useEffect, useRef, useState } from 'react';
import { Building2, ChevronDown, Check } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import useTenantStore from '../../store/useTenantStore';

export default function CompanySwitcher() {
  const { user } = useAuth();
  const companies = useTenantStore((s) => s.companies);
  const selectedCompanyId = useTenantStore((s) => s.selectedCompanyId);
  const selectCompany = useTenantStore((s) => s.selectCompany);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    function onClick(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  // Only super admins manage an active company, and only when there's one to show.
  if (user?.role !== 'SUPER_ADMIN' || companies.length === 0) return null;

  const current = companies.find((c) => c.id === selectedCompanyId);
  const canSwitch = companies.length > 1;

  const handleSelect = (id) => {
    setOpen(false);
    if (id === selectedCompanyId) return;
    selectCompany(id);
    // Reload so every cached/loaded view reflects the newly-selected tenant.
    window.location.reload();
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => canSwitch && setOpen((v) => !v)}
        className={`flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 ${
          canSwitch ? 'hover:bg-slate-50' : 'cursor-default'
        }`}
        aria-haspopup={canSwitch ? 'menu' : undefined}
        aria-expanded={canSwitch ? open : undefined}
        title={current?.name || 'No company selected'}
      >
        <Building2 className="h-4 w-4 text-slate-400" />
        <span className="hidden max-w-[10rem] truncate font-medium lg:inline">
          {current?.name || 'Select company'}
        </span>
        {canSwitch && <ChevronDown className="h-4 w-4 text-slate-400" />}
      </button>

      {open && canSwitch && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-2 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg"
        >
          <p className="border-b border-slate-100 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Switch company
          </p>
          <ul className="max-h-72 overflow-auto py-1">
            {companies.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleSelect(c.id)}
                  className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  <span className="min-w-0 truncate">{c.name}</span>
                  {c.id === selectedCompanyId && (
                    <Check className="h-4 w-4 flex-shrink-0 text-primary" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

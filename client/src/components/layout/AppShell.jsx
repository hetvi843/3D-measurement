// ASC 3D Takeoff — authenticated application shell.
//
// Persistent chrome for every management page: sidebar (desktop) + a slide-over drawer
// (mobile), a top bar carrying the breadcrumb trail and the user menu, and an <Outlet/>
// for the active route's content. Rendered as the element of the RequireAuth layout route.

import React, { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Boxes, Menu, X } from 'lucide-react';
import Sidebar from './Sidebar';
import NavList from './NavList';
import Breadcrumbs from './Breadcrumbs';
import UserMenu from '../auth/UserMenu';
import CompanySwitcher from '../tenant/CompanySwitcher';
import GlobalSearch from '../search/GlobalSearch';

function MobileNav({ open, onClose }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 md:hidden">
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <div className="absolute left-0 top-0 flex h-full w-72 max-w-[85vw] flex-col bg-slate-900 text-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Boxes className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold">ASC 3D Takeoff</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-300 hover:bg-slate-800"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto overscroll-contain p-3">
          <NavList onNavigate={onClose} />
        </nav>
      </div>
    </div>
  );
}

export default function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  // The 3D Takeoff tool renders full-bleed (its own full-height chrome + canvas) rather than
  // inside the padded, max-width management `<main>`, but still keeps the shared sidebar + top
  // bar so navigation is consistent with the rest of the app.
  const isTakeoff = location.pathname === '/takeoff' || location.pathname.startsWith('/takeoff/');

  // Close the mobile drawer on navigation.
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  return (
    <div className={`flex bg-slate-100 ${isTakeoff ? 'h-screen-dvh overflow-hidden' : 'min-h-screen'}`}>
      <Sidebar />
      <MobileNav open={mobileOpen} onClose={() => setMobileOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:h-16 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 md:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <Breadcrumbs />
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            {/* Global search (Ctrl/⌘+K). */}
            <GlobalSearch variant="light" />
            {/* Active-company switcher (SUPER_ADMIN only; hidden otherwise). */}
            <CompanySwitcher />
            {/* UserMenu is dark-themed for the slate TopNav; wrap to keep avatar legible. */}
            <div className="rounded-md bg-slate-900 sm:px-1">
              <UserMenu />
            </div>
          </div>
        </header>

        {isTakeoff ? (
          // Full-bleed, fills the remaining height; the takeoff view manages its own scroll.
          <div className="min-h-0 flex-1 overflow-hidden bg-background">
            <Outlet />
          </div>
        ) : (
          <main className="mx-auto w-full min-w-0 max-w-screen-2xl flex-1 px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
            <Outlet />
          </main>
        )}
      </div>
    </div>
  );
}

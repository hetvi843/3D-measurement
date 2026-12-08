// ASC 3D Takeoff — application sidebar.
//
// Routed navigation: each item is a NavLink driven by the shared NAV_ITEMS config, with
// active styling from react-router. Role-restricted items (e.g. Settings) are hidden for
// users who lack the role, matching the route guard so the menu never offers a dead end.

import React from 'react';
import { Boxes } from 'lucide-react';
import NavList from './NavList';

export default function Sidebar() {
  return (
    <aside className="hidden w-64 flex-shrink-0 flex-col bg-slate-900 text-white md:flex">
      <div className="flex items-center gap-3 border-b border-slate-800 px-6 py-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Boxes className="h-5 w-5" />
        </div>
        <div className="leading-tight">
          <h1 className="text-sm font-semibold tracking-tight">ASC 3D Takeoff</h1>
          <p className="text-[11px] text-slate-400">Building Assessment Platform</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 p-3">
        <NavList />
      </nav>
    </aside>
  );
}

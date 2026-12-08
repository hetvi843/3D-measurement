// ASC 3D Takeoff — shared sidebar navigation list (desktop + mobile).
//
// Single implementation of the nav so the desktop Sidebar and the mobile drawer behave
// identically. Supports three item shapes from NAV_ITEMS:
//   • leaf      — a routed NavLink with active styling
//   • disabled  — a greyed-out, non-interactive parked feature
//   • group     — a collapsible section (e.g. Settings) whose children are routed links
//
// Groups are collapsed by default (Task 10) and expand on click; a group auto-expands and
// highlights when one of its children is the active route ("maintain active state"). Child
// role requirements are honoured so a group with no permitted children is hidden entirely.

import React, { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { NAV_ITEMS } from '../../router/navigation';
import { useAuth } from '../../context/AuthContext';
import { hasRole } from '../../utils/user';

const leafClass = ({ isActive }) =>
  `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
    isActive ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
  }`;

function pathIsActive(pathname, item) {
  if (item.end) return pathname === item.path;
  return pathname === item.path || pathname.startsWith(`${item.path}/`);
}

function LeafLink({ item, onNavigate }) {
  const Icon = item.icon;
  return (
    <NavLink to={item.path} end={item.end} onClick={onNavigate} className={leafClass}>
      {Icon && <Icon size={18} />}
      {item.label}
    </NavLink>
  );
}

function DisabledItem({ item }) {
  const Icon = item.icon;
  return (
    <div
      aria-disabled="true"
      title="Coming soon"
      className="flex cursor-not-allowed items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-500/60"
    >
      <span className="flex items-center gap-3">
        {Icon && <Icon size={18} />}
        {item.label}
      </span>
      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-400">
        Soon
      </span>
    </div>
  );
}

function Group({ item, onNavigate }) {
  const { user } = useAuth();
  const location = useLocation();
  const children = (item.children || []).filter((c) => !c.roles || hasRole(user, c.roles));
  const anyChildActive = children.some((c) => pathIsActive(location.pathname, c));
  // Collapsed by default; open when a child route is active so the active page stays visible.
  const [open, setOpen] = useState(anyChildActive);

  if (children.length === 0) return null;
  const Icon = item.icon;

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
          anyChildActive ? 'text-white' : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
        }`}
      >
        <span className="flex items-center gap-3">
          {Icon && <Icon size={18} />}
          {item.label}
        </span>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 space-y-1 border-l border-slate-800 pl-3">
          {children.map((c) => (
            <LeafLink key={c.path} item={c} onNavigate={onNavigate} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function NavList({ onNavigate }) {
  const { user } = useAuth();
  const items = NAV_ITEMS.filter((item) => !item.roles || hasRole(user, item.roles));

  return (
    <>
      {items.map((item) => {
        if (item.children) return <Group key={item.label} item={item} onNavigate={onNavigate} />;
        if (item.disabled) return <DisabledItem key={item.path} item={item} />;
        return <LeafLink key={item.path} item={item} onNavigate={onNavigate} />;
      })}
    </>
  );
}

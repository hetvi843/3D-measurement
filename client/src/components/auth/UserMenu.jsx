// ASC 3D Takeoff — authenticated-user menu for the top navigation.
//
// Shows the signed-in user's name + role with their initials avatar, and a dropdown
// exposing their email and a Sign out action. All data comes from AuthContext — there
// is no hardcoded user information here.

import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, LogOut, Mail, UserCircle, KeyRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fullName, initials, roleLabel } from '../../utils/user';

export default function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef(null);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return undefined;
    function onClick(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!user) return null;

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
      setOpen(false);
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-3 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-slate-800"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <div className="hidden text-right leading-tight lg:block">
          <p className="text-sm font-medium text-white">{fullName(user)}</p>
          <p className="text-[11px] text-slate-400">{roleLabel(user.role)}</p>
        </div>
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-700 text-sm font-semibold text-white">
          {initials(user)}
        </div>
        <ChevronDown className="hidden h-4 w-4 text-slate-400 lg:block" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-2 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg"
        >
          <div className="border-b border-slate-100 px-4 py-3">
            <p className="text-sm font-medium text-slate-900">{fullName(user)}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
              <Mail className="h-3.5 w-3.5" />
              <span className="truncate">{user.email}</span>
            </p>
            <span className="mt-2 inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              {roleLabel(user.role)}
            </span>
          </div>
          <div className="py-1">
            <Link
              to="/settings/profile"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-slate-700 transition-colors hover:bg-slate-50"
            >
              <UserCircle className="h-4 w-4" />
              Profile
            </Link>
            <Link
              to="/settings/security"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-slate-700 transition-colors hover:bg-slate-50"
            >
              <KeyRound className="h-4 w-4" />
              Change password
            </Link>
          </div>
          <div className="border-t border-slate-100">
            <button
              type="button"
              role="menuitem"
              onClick={handleLogout}
              disabled={signingOut}
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              <LogOut className="h-4 w-4" />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

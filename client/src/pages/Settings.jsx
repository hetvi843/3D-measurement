// ASC 3D Takeoff — Settings (administrative area).
//
// A hub of administrative cards rather than a single page. Cards are role-filtered (hidden
// when the user can't use them, matching the route guards) so the menu never dead-ends.
// Unfinished modules are shown as non-interactive "Coming soon" placeholders instead of
// dead links. Profile + Security are available to every authenticated user.

import React from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  Building2,
  UserCircle,
  KeyRound,
  ChevronRight,
  Boxes,
  Plug,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';

// Live administrative destinations. `roles` undefined → available to everyone.
const CARDS = [
  {
    to: '/settings/users',
    title: 'User Management',
    description: 'Add, edit, deactivate and manage the people who can access this workspace.',
    icon: Users,
    roles: ['COMPANY_ADMIN', 'INSPECTOR'],
  },
  {
    to: '/settings/companies',
    title: 'Company Management',
    description: 'Create and manage the companies (tenants) whose users can access the platform.',
    icon: Building2,
    roles: ['SUPER_ADMIN'],
  },
  {
    to: '/settings/asset-config',
    title: 'Asset Configuration',
    description: 'Manage the categories, types, conditions and manufacturers used when creating assets.',
    icon: Boxes,
    roles: ['COMPANY_ADMIN', 'INSPECTOR'],
  },
  {
    to: '/settings/ai',
    title: 'AI Configuration',
    description:
      'Connect an AI provider (OpenAI, Claude, Gemini, Azure or a local model), test it, and choose the default. Keys are encrypted on the server and never sent to the browser.',
    icon: Sparkles,
    roles: ['COMPANY_ADMIN', 'INSPECTOR'],
  },
  {
    to: '/knowledge',
    title: 'Knowledge Base (SCOUT)',
    description:
      'The shared intelligence every module reads: manufacturer manuals, specifications, building codes, inspection reports and past projects.',
    icon: BookOpen,
  },
  {
    to: '/settings/profile',
    title: 'Profile',
    description: 'View your account details.',
    icon: UserCircle,
  },
  {
    to: '/settings/security',
    title: 'Security',
    description: 'Change the password you use to sign in.',
    icon: KeyRound,
  },
];

// Parked modules — shown as disabled placeholders so the roadmap is visible without dead UI.
const PLACEHOLDERS = [
  { title: 'Integrations', description: 'Connect external tools and services.', icon: Plug },
];

function ActionCard({ to, title, description, icon: Icon }) {
  return (
    <Link
      to={to}
      className="group flex items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-colors hover:border-primary/40 hover:bg-slate-50"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <p className="mt-1 text-sm text-slate-500">{description}</p>
        </div>
      </div>
      <ChevronRight className="mt-1 h-5 w-5 flex-shrink-0 text-slate-300 transition-colors group-hover:text-primary" />
    </Link>
  );
}

function PlaceholderCard({ title, description, icon: Icon }) {
  return (
    <div
      aria-disabled="true"
      className="flex items-start justify-between gap-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-5"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-slate-200/70 text-slate-400">
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-slate-500">{title}</h2>
          <p className="mt-1 text-sm text-slate-400">{description}</p>
        </div>
      </div>
      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
        Coming soon
      </span>
    </div>
  );
}

export default function Settings() {
  const { user } = useAuth();
  const cards = CARDS.filter((c) => !c.roles || hasRole(user, c.roles));

  return (
    <div>
      <PageHeader title="Settings" description="Administrative tools and account configuration." />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {cards.map((c) => (
          <ActionCard key={c.to} {...c} />
        ))}
      </div>

      <h2 className="mb-3 mt-10 text-sm font-semibold text-slate-900">More modules</h2>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {PLACEHOLDERS.map((p) => (
          <PlaceholderCard key={p.title} {...p} />
        ))}
      </div>
    </div>
  );
}

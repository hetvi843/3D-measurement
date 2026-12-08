// ASC 3D Takeoff — central navigation/route metadata.
//
// Single source of truth shared by the Sidebar, Breadcrumbs and route guards so labels,
// icons and role requirements never drift between the menu and the actual routes.
//
//   roles: undefined  → any authenticated user
//   roles: [...]      → only these roles (SUPER_ADMIN always passes; see utils/user)

import {
  LayoutDashboard,
  FolderKanban,
  Boxes,
  ClipboardList,
  PiggyBank,
  FileText,
  Settings,
  Ruler,
  Users,
  Building2,
  LayoutGrid,
  UserCircle,
  KeyRound,
  BookOpen,
  Sparkles,
} from 'lucide-react';

// Primary sidebar destinations (in display order).
//
// Projects are the parent object of the workflow, so they sit directly under the
// Dashboard, followed by the 3D Takeoff tool. `disabled: true` items are shown greyed-out
// and non-clickable (the feature is parked, not removed — see the client direction change).
//
// Settings is a COLLAPSIBLE GROUP (Sprint 2, Task 10): Company Management + User Management
// (and Profile/Security) live under it rather than as loose top-level items. The group is
// collapsed by default and expands on click; it auto-expands + highlights when one of its
// pages is active. Children keep their own role requirements so permissions are unchanged.
export const NAV_ITEMS = [
  { path: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { path: '/projects', label: 'Projects', icon: FolderKanban },
  { path: '/takeoff', label: '3D Takeoff', icon: Ruler },
  { path: '/assets', label: 'Assets', icon: Boxes },
  { path: '/assessments', label: 'Assessments', icon: ClipboardList },
  { path: '/reserve-funds', label: 'Reserve Funds', icon: PiggyBank },
  { path: '/reports', label: 'Reports', icon: FileText },
  // SCOUT: the shared knowledge every module reads. Top-level, not buried in Settings — it is a
  // place people WORK (search a manual, ask a question), not a place they configure something.
  { path: '/knowledge', label: 'Knowledge', icon: BookOpen },
  {
    label: 'Settings',
    icon: Settings,
    children: [
      { path: '/settings', label: 'Overview', icon: LayoutGrid, end: true },
      // Reachable read-only by INSPECTOR as well, matching the API.
      { path: '/settings/users', label: 'User Management', icon: Users, roles: ['COMPANY_ADMIN', 'INSPECTOR'] },
      // Company Management (tenant root) — SUPER_ADMIN only.
      { path: '/settings/companies', label: 'Company Management', icon: Building2, roles: ['SUPER_ADMIN'] },
      // Asset Configuration + AI Configuration are open to INSPECTOR as well as COMPANY_ADMIN,
      // matching the API. These are the two settings an inspector actually works in.
      { path: '/settings/asset-config', label: 'Asset Configuration', icon: Boxes, roles: ['COMPANY_ADMIN', 'INSPECTOR'] },
      { path: '/settings/ai', label: 'AI Configuration', icon: Sparkles, roles: ['COMPANY_ADMIN', 'INSPECTOR'] },
      { path: '/settings/profile', label: 'Profile', icon: UserCircle },
      { path: '/settings/security', label: 'Security', icon: KeyRound },
    ],
  },
];

// Human labels for breadcrumb segments (path segment → label).
export const SEGMENT_LABELS = {
  '': 'Dashboard',
  projects: 'Projects',
  buildings: 'Buildings',
  assets: 'Assets',
  assessments: 'Assessments',
  comparison: 'Comparison',
  'reserve-funds': 'Reserve Funds',
  reports: 'Reports',
  takeoff: '3D Takeoff',
  settings: 'Settings',
  users: 'User Management',
  companies: 'Company Management',
  'asset-config': 'Asset Configuration',
  ai: 'AI Configuration',
  knowledge: 'Knowledge Base',
  profile: 'Profile',
  security: 'Security',
  new: 'New',
  edit: 'Edit',
  unauthorized: 'Access Denied',
};

// ASC 3D Takeoff — presentation helpers for the authenticated user.
//
// Centralizes how a backend user object ({ firstName, lastName, email, role, ... })
// is rendered in the UI so the top nav, header and menus stay consistent.

// Human-friendly labels for the backend Role enum
// (SUPER_ADMIN | COMPANY_ADMIN | INSPECTOR | VIEWER).
const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin',
  COMPANY_ADMIN: 'Company Admin',
  INSPECTOR: 'Inspector',
  VIEWER: 'Viewer',
};

export function fullName(user) {
  if (!user) return '';
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return name || user.email || 'User';
}

export function initials(user) {
  if (!user) return '';
  const first = user.firstName?.[0] ?? '';
  const last = user.lastName?.[0] ?? '';
  const combined = `${first}${last}`.trim();
  if (combined) return combined.toUpperCase();
  return (user.email?.[0] ?? 'U').toUpperCase();
}

export function roleLabel(role) {
  return ROLE_LABELS[role] ?? role ?? '';
}

// SUPER_ADMIN passes every gate (mirrors the backend requireRole semantics).
export function hasRole(user, allowed) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  const list = Array.isArray(allowed) ? allowed : [allowed];
  return list.includes(user.role);
}

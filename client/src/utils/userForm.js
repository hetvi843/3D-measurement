// ASC 3D Takeoff — User form helpers.
//
// Mirrors server/src/validators/user.dto.js so the UI gives instant feedback that matches
// what the API will accept, and converts between string-based form state and the typed API
// payload. Keep these rules in sync with the backend DTO + UserManagementService policies.

export const USER_ROLES = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'INSPECTOR', 'VIEWER'];

export const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin',
  COMPANY_ADMIN: 'Company Admin',
  INSPECTOR: 'Inspector',
  VIEWER: 'Viewer',
};

export const STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

export const PASSWORD_MODES = [
  { value: 'generate', label: 'Generate a temporary password' },
  { value: 'invite', label: 'Send a password-reset link' },
];

// Roles a given actor may assign (mirrors assertRoleAssignable): only a SUPER_ADMIN may
// grant SUPER_ADMIN. Everyone else who can create users (COMPANY_ADMIN) gets the tenant set.
export function assignableRoles(actor) {
  const isSuper = actor?.role === 'SUPER_ADMIN';
  return isSuper ? USER_ROLES : USER_ROLES.filter((r) => r !== 'SUPER_ADMIN');
}

// Whether the actor must / may pick a target company on the form. A SUPER_ADMIN picks the
// company for any tenant role; ordinary admins are pinned to their own company (no picker).
export function needsCompanyPicker(actor, role) {
  return actor?.role === 'SUPER_ADMIN' && role !== 'SUPER_ADMIN';
}

export function emptyUserForm(actor) {
  return {
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    role: 'INSPECTOR',
    companyId: '',
    status: 'active',
    passwordMode: 'generate',
  };
}

// Map an API user object → form state (strings for inputs).
export function userToForm(u) {
  if (!u) return emptyUserForm();
  const s = (v) => (v == null ? '' : String(v));
  return {
    firstName: s(u.firstName),
    lastName: s(u.lastName),
    email: s(u.email),
    phone: s(u.phone),
    role: u.role || 'INSPECTOR',
    companyId: s(u.companyId),
    status: u.isActive ? 'active' : 'inactive',
    passwordMode: 'generate',
  };
}

const trimOrNull = (v) => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

// Strict create payload. Only known DTO keys; companyId only when a super admin targets a
// tenant role (the backend forces a COMPANY_ADMIN to their own company and rejects a company
// for the SUPER_ADMIN role).
export function userToCreatePayload(form, actor) {
  const payload = {
    firstName: form.firstName.trim(),
    lastName: form.lastName.trim(),
    email: form.email.trim().toLowerCase(),
    phone: trimOrNull(form.phone),
    role: form.role,
    isActive: form.status === 'active',
    passwordMode: form.passwordMode,
  };
  if (needsCompanyPicker(actor, form.role) && form.companyId) {
    payload.companyId = form.companyId;
  }
  return payload;
}

// Strict update payload (email is immutable, no passwordMode here).
export function userToUpdatePayload(form, actor) {
  const payload = {
    firstName: form.firstName.trim(),
    lastName: form.lastName.trim(),
    phone: trimOrNull(form.phone),
    role: form.role,
    isActive: form.status === 'active',
  };
  if (needsCompanyPicker(actor, form.role) && form.companyId) {
    payload.companyId = form.companyId;
  }
  return payload;
}

function maxLen(value, max) {
  return (value ?? '').trim().length > max;
}

// Client-side validation mirroring the Zod schema. Returns { field: message }.
export function validateUserForm(form, { isEdit = false, actor } = {}) {
  const errors = {};

  if (!form.firstName.trim()) errors.firstName = 'First name is required';
  else if (maxLen(form.firstName, 100)) errors.firstName = 'Must be 100 characters or fewer';

  if (!form.lastName.trim()) errors.lastName = 'Last name is required';
  else if (maxLen(form.lastName, 100)) errors.lastName = 'Must be 100 characters or fewer';

  if (!isEdit) {
    const email = form.email.trim();
    if (!email) errors.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address';
    else if (email.length > 255) errors.email = 'Email is too long';
  }

  const phone = form.phone.trim();
  if (phone) {
    if (phone.length > 40) errors.phone = 'Phone number is too long';
    else if (!/^[0-9+()\-.\s]*$/.test(phone)) errors.phone = 'Only digits and + ( ) - . are allowed';
  }

  if (!USER_ROLES.includes(form.role)) errors.role = 'Select a valid role';

  if (needsCompanyPicker(actor, form.role) && !form.companyId) {
    errors.companyId = 'Select a company for this user';
  }

  return errors;
}

// Reuse the shared backend-error mapper (identical envelope shape across modules).
export { mapServerErrors } from './buildingForm';

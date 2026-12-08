// ASC 3D Takeoff — Company form helpers.
//
// Mirrors server/src/validators/company.dto.js so the UI gives instant feedback that matches
// what the API will accept, and converts between string-based form state and the typed API
// payload. Keep these rules in sync with the backend DTO.

export const COMPANY_STATUSES = ['ACTIVE', 'SUSPENDED', 'INACTIVE'];

export const COMPANY_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'INACTIVE', label: 'Inactive' },
];

export function emptyCompanyForm() {
  return {
    name: '',
    slug: '',
    status: 'ACTIVE',
  };
}

// Map an API company object → form state (strings for inputs).
export function companyToForm(c) {
  if (!c) return emptyCompanyForm();
  const s = (v) => (v == null ? '' : String(v));
  return {
    name: s(c.name),
    slug: s(c.slug),
    status: c.status || 'ACTIVE',
  };
}

// Derive a URL-safe slug from a name (mirrors the server's slugify for the live preview).
export function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

// Strict create payload. Slug is only sent when the admin typed one (blank → server derives).
export function companyToCreatePayload(form) {
  const payload = {
    name: form.name.trim(),
    status: form.status,
  };
  const slug = form.slug.trim();
  if (slug) payload.slug = slug;
  return payload;
}

// Strict update payload (all editable fields).
export function companyToUpdatePayload(form) {
  return {
    name: form.name.trim(),
    slug: form.slug.trim(),
    status: form.status,
  };
}

// Client-side validation mirroring the Zod schema. Returns { field: message }.
export function validateCompanyForm(form) {
  const errors = {};

  const name = form.name.trim();
  if (!name) errors.name = 'Company name is required';
  else if (name.length > 200) errors.name = 'Must be 200 characters or fewer';

  const slug = form.slug.trim();
  if (slug) {
    if (slug.length < 2) errors.slug = 'Slug must be at least 2 characters';
    else if (slug.length > 80) errors.slug = 'Slug is too long';
    else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      errors.slug = 'Use lowercase letters, numbers and hyphens only';
    }
  }

  if (!COMPANY_STATUSES.includes(form.status)) errors.status = 'Select a valid status';

  return errors;
}

// Reuse the shared backend-error mapper (identical envelope shape across modules).
export { mapServerErrors } from './buildingForm';

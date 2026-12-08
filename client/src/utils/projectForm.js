// ASC 3D Takeoff — Project form helpers.
//
// Mirrors server/src/validators/project.dto.js so the UI gives instant feedback that
// matches what the API will accept, and converts between the string-based form state and
// the typed API payload. Keep these rules in sync with the backend DTO.

export const PROJECT_STATUSES = ['ACTIVE', 'ARCHIVED'];

// Blank form state for the create flow.
export function emptyProjectForm() {
  return {
    name: '',
    description: '',
    status: 'ACTIVE',
  };
}

// Map an API project object → form state (strings for inputs).
export function projectToForm(p) {
  if (!p) return emptyProjectForm();
  const s = (v) => (v == null ? '' : String(v));
  return {
    name: s(p.name),
    description: s(p.description),
    status: p.status || 'ACTIVE',
  };
}

const trimOrNull = (v) => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

// Build the strict API payload. Only known DTO keys are included (the backend rejects
// unknown keys).
export function projectToPayload(form) {
  return {
    name: form.name.trim(),
    description: trimOrNull(form.description),
    status: form.status,
  };
}

function maxLen(value, max) {
  return (value ?? '').trim().length > max;
}

// Client-side validation mirroring the Zod schema. Returns { field: message }.
export function validateProjectForm(form) {
  const errors = {};

  if (!form.name.trim()) errors.name = 'Project name is required';
  else if (maxLen(form.name, 255)) errors.name = 'Must be 255 characters or fewer';

  if (maxLen(form.description, 2000)) {
    errors.description = 'Must be 2000 characters or fewer';
  }

  return errors;
}

// Map a backend ValidationError envelope's `details` ([{ path, message }]) onto form
// fields. Returns { fieldErrors, formError } — formError holds anything not tied to a field.
export function mapServerErrors(error, knownFields) {
  const fieldErrors = {};
  let formError = null;

  const data = error?.response?.data?.error;
  const details = data?.details;

  if (Array.isArray(details) && details.length) {
    for (const d of details) {
      const field = d.path?.split('.')[0];
      if (field && knownFields.includes(field)) fieldErrors[field] = d.message;
      else formError = d.message || formError;
    }
    if (!formError && Object.keys(fieldErrors).length === 0) {
      formError = data?.message || 'Validation failed';
    }
  } else {
    formError = data?.message || null;
  }

  return { fieldErrors, formError };
}

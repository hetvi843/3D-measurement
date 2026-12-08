// ASC 3D Takeoff — Building form helpers.
//
// Mirrors server/src/validators/building.dto.js so the UI gives instant feedback that
// matches what the API will accept, and converts between the string-based form state and
// the typed API payload. Keep these rules in sync with the backend DTO.

export const BUILDING_STATUSES = ['ACTIVE', 'INACTIVE', 'DECOMMISSIONED'];

const CURRENT_YEAR = new Date().getFullYear();
const MAX_YEAR = CURRENT_YEAR + 5;

// Blank form state for the create flow.
export function emptyBuildingForm() {
  return {
    name: '',
    code: '',
    status: 'ACTIVE',
    addressLine1: '',
    addressLine2: '',
    city: '',
    region: '',
    postalCode: '',
    country: '',
    yearBuilt: '',
    storeys: '',
    grossFloorAreaSqm: '',
  };
}

// Map an API building object → form state (strings for inputs).
export function buildingToForm(b) {
  if (!b) return emptyBuildingForm();
  const s = (v) => (v == null ? '' : String(v));
  return {
    name: s(b.name),
    code: s(b.code),
    status: b.status || 'ACTIVE',
    addressLine1: s(b.addressLine1),
    addressLine2: s(b.addressLine2),
    city: s(b.city),
    region: s(b.region),
    postalCode: s(b.postalCode),
    country: s(b.country),
    yearBuilt: s(b.yearBuilt),
    storeys: s(b.storeys),
    grossFloorAreaSqm: s(b.grossFloorAreaSqm),
  };
}

const trimOrNull = (v) => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

const numOrNull = (v) => {
  const t = (v ?? '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isNaN(n) ? null : n;
};

// Build the strict API payload. Only known DTO keys are included (the backend rejects
// unknown keys). Numeric blanks become null (never "" — the backend would coerce "" → 0).
export function buildingToPayload(form) {
  return {
    name: form.name.trim(),
    code: trimOrNull(form.code),
    status: form.status,
    addressLine1: trimOrNull(form.addressLine1),
    addressLine2: trimOrNull(form.addressLine2),
    city: trimOrNull(form.city),
    region: trimOrNull(form.region),
    postalCode: trimOrNull(form.postalCode),
    country: form.country ? form.country.trim().toUpperCase() : null,
    yearBuilt: numOrNull(form.yearBuilt),
    storeys: numOrNull(form.storeys),
    grossFloorAreaSqm: numOrNull(form.grossFloorAreaSqm),
  };
}

function maxLen(value, max) {
  return (value ?? '').trim().length > max;
}

// Client-side validation mirroring the Zod schema. Returns { field: message }.
export function validateBuildingForm(form) {
  const errors = {};

  if (!form.name.trim()) errors.name = 'Building name is required';
  else if (maxLen(form.name, 255)) errors.name = 'Must be 255 characters or fewer';

  if (maxLen(form.code, 64)) errors.code = 'Must be 64 characters or fewer';
  if (maxLen(form.addressLine1, 255)) errors.addressLine1 = 'Must be 255 characters or fewer';
  if (maxLen(form.addressLine2, 255)) errors.addressLine2 = 'Must be 255 characters or fewer';
  if (maxLen(form.city, 120)) errors.city = 'Must be 120 characters or fewer';
  if (maxLen(form.region, 120)) errors.region = 'Must be 120 characters or fewer';
  if (maxLen(form.postalCode, 20)) errors.postalCode = 'Must be 20 characters or fewer';

  const country = form.country.trim();
  if (country && !/^[A-Za-z]{2}$/.test(country)) {
    errors.country = 'Use a 2-letter ISO code, e.g. US or CA';
  }

  const year = form.yearBuilt.trim();
  if (year) {
    const n = Number(year);
    if (!Number.isInteger(n)) errors.yearBuilt = 'Enter a whole year';
    else if (n < 1800) errors.yearBuilt = 'Year seems too early';
    else if (n > MAX_YEAR) errors.yearBuilt = `Year cannot be after ${MAX_YEAR}`;
  }

  const storeys = form.storeys.trim();
  if (storeys) {
    const n = Number(storeys);
    if (!Number.isInteger(n)) errors.storeys = 'Enter a whole number';
    else if (n < 1 || n > 300) errors.storeys = 'Must be between 1 and 300';
  }

  const gfa = form.grossFloorAreaSqm.trim();
  if (gfa) {
    const n = Number(gfa);
    if (Number.isNaN(n)) errors.grossFloorAreaSqm = 'Enter a number';
    else if (n <= 0) errors.grossFloorAreaSqm = 'Must be greater than 0';
    else if (n > 100_000_000) errors.grossFloorAreaSqm = 'Value is too large';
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

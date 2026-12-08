// ASC 3D Takeoff — Assessment form helpers.
//
// Mirrors server/src/validators/assessment.dto.js so the UI gives instant feedback that
// matches what the API will accept, and converts between the string-based form state and the
// typed API payload. Covers the assessment itself plus its sub-resources (reports,
// measurements). Keep these rules in sync with the backend DTO.
//
// NOTE: blank optional values become `null` (never "") — EXCEPT `assessmentYear`, which the
// backend coerces (null → 0 → fails the 1900 floor); it is omitted entirely when blank.

export { mapServerErrors } from './buildingForm';

// Mirror the Prisma AssessmentStatus enum.
export const ASSESSMENT_STATUSES = ['DRAFT', 'IN_PROGRESS', 'COMPLETED', 'ARCHIVED'];

// App-layer assessment types (assessment.dto.js ASSESSMENT_TYPES).
export const ASSESSMENT_TYPES = [
  'CONDITION_ASSESSMENT',
  'RESERVE_FUND_STUDY',
  'ASSET_ASSESSMENT',
  'FULL_ASSESSMENT',
  'ANNUAL_REVIEW',
  'OTHER',
];

// Report lookups (assessment.dto.js). The API status lifecycle is Draft → Final → Archived.
export const REPORT_TYPES = ['CONDITION', 'RESERVE_FUND', 'ASSET', 'FULL_ASSESSMENT'];
export const REPORT_STATUSES = ['DRAFT', 'FINAL', 'ARCHIVED'];

// Measurement lookups (assessment.dto.js).
export const MEASUREMENT_SCOPES = ['INTERIOR', 'EXTERIOR'];
export const LINEAR_UNITS = ['mm', 'cm', 'm', 'km', 'in', 'ft', 'yd'];
export const AREA_UNITS = ['sqmm', 'sqcm', 'sqm', 'm2', 'sqft', 'ft2', 'sqyd'];
export const VOLUME_UNITS = ['m3', 'cum', 'cbm', 'l', 'ft3', 'cuft', 'gal'];
export const MEASUREMENT_UNITS = [...LINEAR_UNITS, ...AREA_UNITS, ...VOLUME_UNITS, 'count'];

// Grouped for an <optgroup> unit picker.
export const MEASUREMENT_UNIT_GROUPS = [
  { label: 'Linear', units: LINEAR_UNITS },
  { label: 'Area', units: AREA_UNITS },
  { label: 'Volume', units: VOLUME_UNITS },
  { label: 'Other', units: ['count'] },
];

const CURRENT_YEAR = new Date().getFullYear();
const MAX_YEAR = CURRENT_YEAR + 50;

// Turn an ENUM_TOKEN into "Enum token" for option labels.
export function humanizeEnum(value) {
  if (!value) return '';
  return value
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// --- value conversion -------------------------------------------------------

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

const dateToInput = (v) => {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

function maxLen(value, max) {
  return (value ?? '').trim().length > max;
}

// --- assessment form --------------------------------------------------------

export function emptyAssessmentForm(defaults = {}) {
  return {
    buildingId: '',
    assessmentYear: '',
    title: '',
    assessmentDate: '',
    completedDate: '',
    status: 'DRAFT',
    assessmentType: 'CONDITION_ASSESSMENT',
    summary: '',
    findings: '',
    recommendations: '',
    overallCondition: '',
    ...defaults,
  };
}

export function assessmentToForm(a) {
  if (!a) return emptyAssessmentForm();
  const s = (v) => (v == null ? '' : String(v));
  return {
    buildingId: s(a.buildingId),
    assessmentYear: s(a.assessmentYear),
    title: s(a.title),
    assessmentDate: dateToInput(a.assessmentDate),
    completedDate: dateToInput(a.completedDate),
    status: a.status || 'DRAFT',
    assessmentType: a.assessmentType || 'CONDITION_ASSESSMENT',
    summary: s(a.summary),
    findings: s(a.findings),
    recommendations: s(a.recommendations),
    overallCondition: s(a.overallCondition),
  };
}

// Build the strict API payload. `assessmentYear` is omitted when blank (never sent as null);
// `inspectorId` is not editable in the UI (no users lookup endpoint) so it is left untouched.
export function assessmentToPayload(form) {
  const year = numOrNull(form.assessmentYear);
  return {
    buildingId: form.buildingId || undefined,
    assessmentYear: year == null ? undefined : year,
    title: trimOrNull(form.title),
    assessmentDate: trimOrNull(form.assessmentDate),
    completedDate: trimOrNull(form.completedDate),
    status: form.status,
    assessmentType: form.assessmentType,
    summary: trimOrNull(form.summary),
    findings: trimOrNull(form.findings),
    recommendations: trimOrNull(form.recommendations),
    overallCondition: numOrNull(form.overallCondition),
  };
}

// Client-side validation mirroring the Zod schema. `isEdit` relaxes the create-only rule
// that requires a year or a date (on edit the backend retains the existing values).
export function validateAssessmentForm(form, { isEdit = false } = {}) {
  const errors = {};

  if (!form.buildingId) errors.buildingId = 'Select a building';

  const year = form.assessmentYear.trim();
  if (year) {
    const n = Number(year);
    if (!Number.isInteger(n)) errors.assessmentYear = 'Enter a whole year';
    else if (n < 1900) errors.assessmentYear = 'Year seems too early';
    else if (n > MAX_YEAR) errors.assessmentYear = `Year cannot be after ${MAX_YEAR}`;
  }

  if (!isEdit && !year && !form.assessmentDate.trim()) {
    errors.assessmentYear = 'Provide an assessment year or date';
  }

  if (maxLen(form.title, 255)) errors.title = 'Must be 255 characters or fewer';
  if (maxLen(form.summary, 5000)) errors.summary = 'Must be 5000 characters or fewer';
  if (maxLen(form.findings, 20000)) errors.findings = 'Must be 20000 characters or fewer';
  if (maxLen(form.recommendations, 20000)) {
    errors.recommendations = 'Must be 20000 characters or fewer';
  }

  const cond = form.overallCondition.trim();
  if (cond) {
    const n = Number(cond);
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      errors.overallCondition = 'Must be between 1 and 5';
    }
  }

  return errors;
}

// --- report form ------------------------------------------------------------

export function emptyReportForm() {
  return { reportType: 'CONDITION', title: '', status: 'DRAFT', storageKey: '' };
}

export function reportToPayload(form) {
  return {
    reportType: form.reportType,
    title: form.title.trim(),
    status: form.status,
    storageKey: trimOrNull(form.storageKey),
  };
}

export function validateReportForm(form) {
  const errors = {};
  if (!form.title.trim()) errors.title = 'Report title is required';
  else if (maxLen(form.title, 255)) errors.title = 'Must be 255 characters or fewer';
  if (maxLen(form.storageKey, 512)) errors.storageKey = 'Must be 512 characters or fewer';
  return errors;
}

// --- measurement form -------------------------------------------------------

export function emptyMeasurementForm() {
  return { scope: 'INTERIOR', type: '', value: '', unit: 'sqm', notes: '' };
}

export function measurementToPayload(form) {
  return {
    scope: form.scope,
    type: form.type.trim(),
    value: numOrNull(form.value),
    unit: form.unit,
    notes: trimOrNull(form.notes),
  };
}

export function validateMeasurementForm(form) {
  const errors = {};
  if (!MEASUREMENT_SCOPES.includes(form.scope)) errors.scope = 'Choose a scope';
  if (!form.type.trim()) errors.type = 'Measurement type is required';
  else if (maxLen(form.type, 120)) errors.type = 'Must be 120 characters or fewer';

  const val = form.value.trim();
  if (!val) errors.value = 'Value is required';
  else if (!Number.isFinite(Number(val))) errors.value = 'Enter a number';

  if (!MEASUREMENT_UNITS.includes(form.unit)) errors.unit = 'Choose a unit';
  if (maxLen(form.notes, 2000)) errors.notes = 'Must be 2000 characters or fewer';
  return errors;
}

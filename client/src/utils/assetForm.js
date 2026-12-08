// ASC 3D Takeoff — Asset form helpers.
//
// Mirrors server/src/validators/asset.dto.js so the UI gives instant feedback that matches
// what the API will accept, and converts between the string-based form state and the typed
// API payload. Keep these rules in sync with the backend DTO.
//
// NOTE: blank optional values become `null` (never "") — the backend coerces "" → 0 for
// numbers and Invalid Date for dates, so empty strings must not be sent.

export { mapServerErrors } from './buildingForm';

// Mirror the Prisma AssetStatus / AssetPriority enums (asset.dto.js).
export const ASSET_STATUSES = [
  'ACTIVE',
  'NEEDS_REPAIR',
  'NEEDS_REPLACEMENT',
  'REPLACED',
  'DECOMMISSIONED',
];
export const ASSET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

// Business-friendly lifecycle event verbs (asset.dto.js LIFECYCLE_EVENT_TYPES).
export const LIFECYCLE_EVENT_TYPES = [
  'INSTALLED',
  'INSPECTED',
  'REPAIRED',
  'REPLACED',
  'RETIRED',
];

// Money column bound: Decimal(14,2) → 999,999,999.99 (asset.dto.js MAX_MONEY).
const MAX_MONEY = 999_999_999.99;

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

// API date (ISO) → <input type="date"> value (YYYY-MM-DD), or '' when absent.
const dateToInput = (v) => {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

// --- asset form -------------------------------------------------------------

export function emptyAssetForm(defaults = {}) {
  return {
    projectId: '',
    categoryId: '',
    assetTypeId: '',
    assetConditionId: '',
    buildingElementTypeId: '',
    buildingElementSubtypeId: '',
    manufacturerId: '',
    name: '',
    status: 'ACTIVE',
    priority: 'MEDIUM',
    modelNumber: '',
    serialNumber: '',
    location: '',
    installDate: '',
    expectedLifeYears: '',
    warrantyExpiry: '',
    conditionRating: '',
    replacementCost: '',
    notes: '',
    ...defaults,
  };
}

// Map an API asset object → form state (strings for inputs).
export function assetToForm(a) {
  if (!a) return emptyAssetForm();
  const s = (v) => (v == null ? '' : String(v));
  return {
    projectId: s(a.projectId),
    categoryId: s(a.categoryId),
    assetTypeId: s(a.assetTypeId),
    assetConditionId: s(a.assetConditionId),
    buildingElementTypeId: s(a.buildingElementTypeId),
    buildingElementSubtypeId: s(a.buildingElementSubtypeId),
    manufacturerId: s(a.manufacturerId),
    name: s(a.name),
    status: a.status || 'ACTIVE',
    priority: a.priority || 'MEDIUM',
    modelNumber: s(a.modelNumber),
    serialNumber: s(a.serialNumber),
    location: s(a.location),
    installDate: dateToInput(a.installDate),
    expectedLifeYears: s(a.expectedLifeYears),
    warrantyExpiry: dateToInput(a.warrantyExpiry),
    conditionRating: s(a.conditionRating),
    replacementCost: s(a.replacementCost),
    notes: s(a.notes),
  };
}

// Build the strict API payload. Only known DTO keys are included (the backend rejects
// unknown keys). Optional FK selects send `null` when cleared (so an update can detach them);
// the required manufacturerId sends its value. `metadata` is intentionally omitted.
export function assetToPayload(form) {
  return {
    projectId: form.projectId || null,
    categoryId: form.categoryId || null,
    assetTypeId: form.assetTypeId || null,
    assetConditionId: form.assetConditionId || null,
    buildingElementTypeId: form.buildingElementTypeId || null,
    buildingElementSubtypeId: form.buildingElementSubtypeId || null,
    manufacturerId: form.manufacturerId || undefined,
    name: form.name.trim(),
    status: form.status,
    priority: form.priority,
    modelNumber: trimOrNull(form.modelNumber),
    serialNumber: trimOrNull(form.serialNumber),
    location: trimOrNull(form.location),
    installDate: trimOrNull(form.installDate),
    expectedLifeYears: numOrNull(form.expectedLifeYears),
    warrantyExpiry: trimOrNull(form.warrantyExpiry),
    conditionRating: numOrNull(form.conditionRating),
    replacementCost: numOrNull(form.replacementCost),
    notes: trimOrNull(form.notes),
  };
}

function maxLen(value, max) {
  return (value ?? '').trim().length > max;
}

// Client-side validation mirroring the Zod schema. Returns { field: message }.
export function validateAssetForm(form) {
  const errors = {};

  if (!form.manufacturerId) errors.manufacturerId = 'Select a manufacturer';

  if (!form.name.trim()) errors.name = 'Asset name is required';
  else if (maxLen(form.name, 255)) errors.name = 'Must be 255 characters or fewer';

  if (maxLen(form.modelNumber, 255)) errors.modelNumber = 'Must be 255 characters or fewer';
  if (maxLen(form.serialNumber, 255)) errors.serialNumber = 'Must be 255 characters or fewer';
  if (maxLen(form.location, 255)) errors.location = 'Must be 255 characters or fewer';
  if (maxLen(form.notes, 5000)) errors.notes = 'Must be 5000 characters or fewer';

  const life = form.expectedLifeYears.trim();
  if (life) {
    const n = Number(life);
    if (!Number.isInteger(n)) errors.expectedLifeYears = 'Enter a whole number of years';
    else if (n < 1) errors.expectedLifeYears = 'Must be at least 1';
    else if (n > 150) errors.expectedLifeYears = 'Value seems too large';
  }

  const cond = form.conditionRating.trim();
  if (cond) {
    const n = Number(cond);
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      errors.conditionRating = 'Must be between 1 and 5';
    }
  }

  const cost = form.replacementCost.trim();
  if (cost) {
    const n = Number(cost);
    if (Number.isNaN(n)) errors.replacementCost = 'Enter a number';
    else if (n < 0) errors.replacementCost = 'Cannot be negative';
    else if (n > MAX_MONEY) errors.replacementCost = 'Value is too large';
  }

  return errors;
}

// --- lifecycle event form ---------------------------------------------------

export function emptyEventForm() {
  return {
    type: 'INSPECTED',
    eventDate: new Date().toISOString().slice(0, 10),
    conditionRating: '',
    cost: '',
    notes: '',
  };
}

// Strict payload for POST /assets/:id/events. assessmentId is omitted (optional link).
export function eventToPayload(form) {
  return {
    type: form.type,
    eventDate: trimOrNull(form.eventDate) ?? undefined,
    conditionRating: numOrNull(form.conditionRating),
    cost: numOrNull(form.cost),
    notes: trimOrNull(form.notes),
  };
}

export function validateEventForm(form) {
  const errors = {};

  if (!LIFECYCLE_EVENT_TYPES.includes(form.type)) errors.type = 'Choose an event type';
  if (!form.eventDate.trim()) errors.eventDate = 'Event date is required';

  const cond = form.conditionRating.trim();
  if (cond) {
    const n = Number(cond);
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      errors.conditionRating = 'Must be between 1 and 5';
    }
  }

  const cost = form.cost.trim();
  if (cost) {
    const n = Number(cost);
    if (Number.isNaN(n)) errors.cost = 'Enter a number';
    else if (n < 0) errors.cost = 'Cannot be negative';
    else if (n > MAX_MONEY) errors.cost = 'Value is too large';
  }

  if (maxLen(form.notes, 5000)) errors.notes = 'Must be 5000 characters or fewer';

  return errors;
}

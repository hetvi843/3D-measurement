// ASC 3D Takeoff — Reserve Fund form helpers.
//
// Mirrors server/src/validators/reserveFund.dto.js so the UI validates the same way the API
// will, and converts between the string-based form state and the typed API payload. A plan
// is a long-horizon funding model for one building; items are the per-year line entries.
// Rates are stored as fractions (0.03) on the wire but edited as percentages (3) in the UI.

export { mapServerErrors } from './buildingForm';

const CURRENT_YEAR = new Date().getFullYear();
const MAX_YEAR = CURRENT_YEAR + 100;
const MAX_MONEY = 99_999_999_999_999.99;

const trimOrNull = (v) => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};
const numOrNull = (v) => {
  const t = (v ?? '').toString().trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isNaN(n) ? null : n;
};

// --- currency / percent formatting -----------------------------------------
export function formatMoney(value, { maximumFractionDigits = 0 } = {}) {
  if (value == null || value === '') return '—';
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits,
  }).format(Number(value) || 0);
}

export function formatPercent(fraction) {
  if (fraction == null) return '—';
  return `${(Number(fraction) * 100).toFixed(2).replace(/\.00$/, '')}%`;
}

// --- plan form --------------------------------------------------------------
export function emptyPlanForm(defaults = {}) {
  return {
    buildingId: '',
    name: '',
    planStartYear: String(CURRENT_YEAR),
    horizonYears: '30',
    openingBalance: '0',
    inflationRate: '3', // percent in the UI
    interestRate: '2', // percent in the UI
    ...defaults,
  };
}

export function planToForm(p) {
  if (!p) return emptyPlanForm();
  const s = (v) => (v == null ? '' : String(v));
  return {
    buildingId: s(p.buildingId),
    name: s(p.name),
    planStartYear: s(p.planStartYear),
    horizonYears: s(p.horizonYears),
    openingBalance: s(p.openingBalance),
    // Fractions on the wire → percentages in the form.
    inflationRate: p.inflationRate == null ? '' : String(+(Number(p.inflationRate) * 100).toFixed(4)),
    interestRate: p.interestRate == null ? '' : String(+(Number(p.interestRate) * 100).toFixed(4)),
  };
}

export function planToPayload(form) {
  return {
    buildingId: form.buildingId || undefined,
    name: trimOrNull(form.name),
    planStartYear: numOrNull(form.planStartYear) ?? undefined,
    horizonYears: numOrNull(form.horizonYears) ?? undefined,
    openingBalance: numOrNull(form.openingBalance) ?? 0,
    // Percentages in the form → fractions on the wire.
    inflationRate: (numOrNull(form.inflationRate) ?? 0) / 100,
    interestRate: (numOrNull(form.interestRate) ?? 0) / 100,
  };
}

export function validatePlanForm(form) {
  const errors = {};
  if (!form.buildingId) errors.buildingId = 'Select a building';
  if (!form.name.trim()) errors.name = 'Plan name is required';
  else if (form.name.trim().length > 255) errors.name = 'Must be 255 characters or fewer';

  const start = numOrNull(form.planStartYear);
  if (start == null || !Number.isInteger(start)) errors.planStartYear = 'Enter a start year';
  else if (start < 1900) errors.planStartYear = 'Year seems too early';
  else if (start > MAX_YEAR) errors.planStartYear = `Year cannot be after ${MAX_YEAR}`;

  const horizon = numOrNull(form.horizonYears);
  if (horizon == null || !Number.isInteger(horizon)) errors.horizonYears = 'Enter a whole number';
  else if (horizon < 1) errors.horizonYears = 'Must be at least 1';
  else if (horizon > 100) errors.horizonYears = 'Cannot exceed 100';

  const opening = numOrNull(form.openingBalance);
  if (opening == null) errors.openingBalance = 'Enter an amount';
  else if (opening < 0) errors.openingBalance = 'Cannot be negative';
  else if (opening > MAX_MONEY) errors.openingBalance = 'Amount is too large';

  for (const key of ['inflationRate', 'interestRate']) {
    const pct = numOrNull(form[key]);
    if (pct == null) errors[key] = 'Enter a percentage';
    else if (pct < 0) errors[key] = 'Cannot be negative';
    else if (pct > 100) errors[key] = 'Must be 0–100%';
  }
  return errors;
}

// --- item form --------------------------------------------------------------
export function emptyItemForm(defaults = {}) {
  return { year: String(CURRENT_YEAR), description: '', expense: '0', contribution: '0', ...defaults };
}

export function itemToForm(it) {
  if (!it) return emptyItemForm();
  const s = (v) => (v == null ? '' : String(v));
  return {
    year: s(it.year),
    description: s(it.description),
    expense: s(it.expense),
    contribution: s(it.contribution),
  };
}

export function itemToPayload(form) {
  return {
    year: numOrNull(form.year) ?? undefined,
    description: trimOrNull(form.description),
    expense: numOrNull(form.expense) ?? 0,
    contribution: numOrNull(form.contribution) ?? 0,
  };
}

export function validateItemForm(form, { planStartYear, horizonYears } = {}) {
  const errors = {};
  const year = numOrNull(form.year);
  if (year == null || !Number.isInteger(year)) errors.year = 'Enter a year';
  else if (planStartYear != null && horizonYears != null) {
    const last = planStartYear + horizonYears - 1;
    if (year < planStartYear || year > last) errors.year = `Must be within ${planStartYear}–${last}`;
  }
  const expense = numOrNull(form.expense);
  if (expense == null) errors.expense = 'Enter an amount';
  else if (expense < 0) errors.expense = 'Cannot be negative';
  const contribution = numOrNull(form.contribution);
  if (contribution == null) errors.contribution = 'Enter an amount';
  else if (contribution < 0) errors.contribution = 'Cannot be negative';
  if ((form.description ?? '').trim().length > 255) errors.description = 'Must be 255 characters or fewer';
  return errors;
}

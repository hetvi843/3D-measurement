// ASC 3D Takeoff — Assessment Measurements panel (sub-resource of one assessment).
//
// Lists recorded measurements (interior/exterior dimensions, areas, volumes), lets elevated
// roles record a new one inline, and shows the backend's area/volume/dimension roll-up
// (GET /measurements/summary) split by scope. The list and summary are fetched together so a
// successful create refreshes both.

import React, { useState } from 'react';
import { Ruler, Plus, Loader2, AlertCircle } from 'lucide-react';
import LoadingState from '../ui/LoadingState';
import ErrorState from '../ui/ErrorState';
import EmptyState from '../ui/EmptyState';
import { Field, TextInput, SelectInput } from '../ui/Field';
import { useApiResource } from '../../hooks/useApiResource';
import { useToast } from '../../context/ToastContext';
import { assessmentsApi } from '../../services/resources';
import {
  MEASUREMENT_SCOPES,
  MEASUREMENT_UNIT_GROUPS,
  humanizeEnum,
  emptyMeasurementForm,
  measurementToPayload,
  validateMeasurementForm,
  mapServerErrors,
} from '../../utils/assessmentForm';

// Render a per-unit total map ({ sqm: 120, ft2: 50 }) as "120 sqm, 50 ft2".
function unitTotals(map = {}) {
  const entries = Object.entries(map);
  if (entries.length === 0) return null;
  return entries
    .map(([unit, total]) => `${Number(total).toLocaleString()} ${unit}`)
    .join(', ');
}

function ScopeSummary({ scope, bucket }) {
  if (!bucket) return null;
  const rows = [
    ['Dimensions', unitTotals(bucket.dimension)],
    ['Area', unitTotals(bucket.area)],
    ['Volume', unitTotals(bucket.volume)],
  ].filter(([, v]) => v);

  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {humanizeEnum(scope)}
        </span>
        <span className="text-xs text-slate-400">{bucket.count ?? 0} measurements</span>
      </div>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-slate-400">No area/volume/dimension totals.</p>
      ) : (
        <dl className="mt-2 space-y-1">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 text-xs">
              <dt className="text-slate-500">{label}</dt>
              <dd className="text-right font-medium text-slate-800">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export default function MeasurementsPanel({ assessmentId, canEdit }) {
  const toast = useToast();
  const state = useApiResource(
    () =>
      Promise.all([
        assessmentsApi.listMeasurements(assessmentId),
        assessmentsApi.measurementSummary(assessmentId),
      ]).then(([measurements, summary]) => ({ measurements, summary })),
    [assessmentId]
  );
  const measurements = state.data?.measurements ?? [];
  const summary = state.data?.summary;

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyMeasurementForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  const setField = (name) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const resetForm = () => {
    setForm(emptyMeasurementForm());
    setErrors({});
    setFormError(null);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (saving) return;
    const clientErrors = validateMeasurementForm(form);
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await assessmentsApi.createMeasurement(assessmentId, measurementToPayload(form));
      toast.success('Measurement recorded');
      resetForm();
      setOpen(false);
      state.reload();
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(
        err,
        Object.keys(emptyMeasurementForm())
      );
      setErrors(fieldErrors);
      setFormError(fe || 'Could not record the measurement');
      toast.error(fe || 'Could not record the measurement');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Ruler className="h-4 w-4 text-slate-400" />
          <h2 className="text-sm font-semibold text-slate-900">Measurements</h2>
        </div>
        {canEdit && !open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            Record measurement
          </button>
        )}
      </div>

      {/* Summary roll-up */}
      {!state.loading && !state.error && summary && summary.totalMeasurements > 0 && (
        <div className="border-b border-slate-100 p-5">
          <p className="mb-3 text-xs font-medium text-slate-500">
            Summary · {summary.totalMeasurements} total
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ScopeSummary scope="INTERIOR" bucket={summary.byScope?.INTERIOR} />
            <ScopeSummary scope="EXTERIOR" bucket={summary.byScope?.EXTERIOR} />
          </div>
        </div>
      )}

      {canEdit && open && (
        <form onSubmit={handleCreate} noValidate className="border-b border-slate-100 bg-slate-50/60 p-5">
          {formError && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Scope" htmlFor="mScope" required error={errors.scope}>
              <SelectInput id="mScope" value={form.scope} onChange={setField('scope')} error={errors.scope}>
                {MEASUREMENT_SCOPES.map((s) => (
                  <option key={s} value={s}>
                    {humanizeEnum(s)}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field
              label="Type"
              htmlFor="mType"
              required
              error={errors.type}
              hint="e.g. wall_area, perimeter"
            >
              <TextInput
                id="mType"
                value={form.type}
                onChange={setField('type')}
                error={errors.type}
                maxLength={120}
                placeholder="roof_area"
              />
            </Field>
            <Field label="Value" htmlFor="mValue" required error={errors.value}>
              <TextInput
                id="mValue"
                type="number"
                step="any"
                value={form.value}
                onChange={setField('value')}
                error={errors.value}
                placeholder="120.5"
              />
            </Field>
            <Field label="Unit" htmlFor="mUnit" required error={errors.unit}>
              <SelectInput id="mUnit" value={form.unit} onChange={setField('unit')} error={errors.unit}>
                {MEASUREMENT_UNIT_GROUPS.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.units.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </SelectInput>
            </Field>
            <div className="sm:col-span-2 lg:col-span-4">
              <Field label="Notes" htmlFor="mNotes" error={errors.notes}>
                <TextInput
                  id="mNotes"
                  value={form.notes}
                  onChange={setField('notes')}
                  error={errors.notes}
                  maxLength={2000}
                  placeholder="Optional context for this measurement"
                />
              </Field>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setOpen(false);
              }}
              className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? 'Saving…' : 'Record measurement'}
            </button>
          </div>
        </form>
      )}

      <div className="p-2">
        {state.loading ? (
          <LoadingState label="Loading measurements…" />
        ) : state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : measurements.length === 0 ? (
          <EmptyState
            icon={Ruler}
            title="No measurements yet"
            message="Interior and exterior measurements recorded for this assessment will appear here."
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {measurements.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-4 px-3 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-900">{m.type}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      {humanizeEnum(m.scope)}
                    </span>
                  </div>
                  {m.notes && <p className="mt-1 text-sm text-slate-600">{m.notes}</p>}
                </div>
                <div className="flex-shrink-0 text-right text-sm font-medium text-slate-900">
                  {Number(m.value).toLocaleString()} {m.unit}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

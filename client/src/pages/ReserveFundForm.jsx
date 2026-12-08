// ASC 3D Takeoff — Reserve Fund plan create/edit workflow.
//
// One component serves /reserve-funds/new (create) and /reserve-funds/:id/edit (edit),
// keyed off the :id route param. Edit mode fetches the plan and prefills the form. Building
// options are loaded live. Submit validates client-side (rules mirror the backend DTO),
// POSTs/PUTs, surfaces server validation errors against the right fields, toasts success,
// and navigates to the plan detail page.

import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import { Field, TextInput, SelectInput } from '../components/ui/Field';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { reserveFundsApi, buildingsApi } from '../services/resources';
import {
  emptyPlanForm,
  planToForm,
  planToPayload,
  validatePlanForm,
  mapServerErrors,
} from '../utils/reserveFundForm';

const KNOWN_FIELDS = Object.keys(emptyPlanForm());

export default function ReserveFundForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();

  const existing = useApiResource(
    () => (isEdit ? reserveFundsApi.get(id) : Promise.resolve(null)),
    [id]
  );
  const buildingsState = useApiResource(() => buildingsApi.list({ pageSize: 100 }), []);
  // Only VALID buildings belong in the picker: a decommissioned building, or one whose project
  // has been archived, is not something a new reserve-fund plan should be attached to. In edit
  // mode we keep the plan's current building even if it has since been retired, so the form does
  // not silently drop the association the plan already has.
  const allBuildings = buildingsState.data?.data ?? [];
  const buildings = allBuildings.filter((b) => {
    if (isEdit && existing.data && b.id === existing.data.buildingId) return true;
    if (b.status === 'DECOMMISSIONED') return false;
    if (b.project && b.project.status === 'ARCHIVED') return false;
    return true;
  });

  const [form, setForm] = useState(emptyPlanForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeded, setSeeded] = useState(!isEdit);

  useEffect(() => {
    if (isEdit && existing.data && !seeded) {
      setForm(planToForm(existing.data));
      setSeeded(true);
    }
  }, [isEdit, existing.data, seeded]);

  const setField = (name) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const clientErrors = validatePlanForm(form);
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setErrors({});
    try {
      const payload = planToPayload(form);
      const saved = isEdit
        ? await reserveFundsApi.update(id, payload)
        : await reserveFundsApi.create(payload);
      toast.success(isEdit ? 'Plan updated' : 'Plan created');
      navigate(`/reserve-funds/${saved.id}`);
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(err, KNOWN_FIELDS);
      setErrors(fieldErrors);
      setFormError(fe || 'Could not save the plan. Please review the form and try again.');
      toast.error(fe || 'Could not save the plan');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelTo = isEdit ? `/reserve-funds/${id}` : '/reserve-funds';

  if (isEdit && existing.loading && !seeded) {
    return (
      <div>
        <PageHeader title="Edit Reserve Fund Plan" />
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading plan…" />
        </div>
      </div>
    );
  }
  if (isEdit && existing.error) {
    return (
      <div>
        <PageHeader title="Edit Reserve Fund Plan" />
        <ErrorState error={existing.error} onRetry={existing.reload} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Link
        to={cancelTo}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        {isEdit ? 'Back to plan' : 'Back to reserve funds'}
      </Link>

      <PageHeader
        title={isEdit ? 'Edit Reserve Fund Plan' : 'New Reserve Fund Plan'}
        description="A long-horizon capital funding model for one building."
      />

      <form
        onSubmit={handleSubmit}
        className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        {formError && (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {formError}
          </div>
        )}

        <Field label="Plan name" htmlFor="name" required error={errors.name}>
          <TextInput
            id="name"
            value={form.name}
            onChange={setField('name')}
            error={errors.name}
            placeholder="e.g. 30-Year Reserve Fund Study"
            maxLength={255}
          />
        </Field>

        <Field label="Building" htmlFor="buildingId" required error={errors.buildingId}>
          <SelectInput
            id="buildingId"
            value={form.buildingId}
            onChange={setField('buildingId')}
            error={errors.buildingId}
            disabled={isEdit}
          >
            <option value="">Select a building…</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.project ? ` — ${b.project.name}` : ''}
                {b.code ? ` (${b.code})` : ''}
              </option>
            ))}
          </SelectInput>
        </Field>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Start year" htmlFor="planStartYear" required error={errors.planStartYear}>
            <TextInput
              id="planStartYear"
              type="number"
              value={form.planStartYear}
              onChange={setField('planStartYear')}
              error={errors.planStartYear}
            />
          </Field>
          <Field
            label="Horizon (years)"
            htmlFor="horizonYears"
            required
            error={errors.horizonYears}
            hint="1–100 years"
          >
            <TextInput
              id="horizonYears"
              type="number"
              value={form.horizonYears}
              onChange={setField('horizonYears')}
              error={errors.horizonYears}
            />
          </Field>
        </div>

        <Field
          label="Opening balance"
          htmlFor="openingBalance"
          required
          error={errors.openingBalance}
          hint="Reserve balance at the start of the plan (USD)"
        >
          <TextInput
            id="openingBalance"
            type="number"
            step="0.01"
            value={form.openingBalance}
            onChange={setField('openingBalance')}
            error={errors.openingBalance}
          />
        </Field>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field
            label="Inflation rate (%)"
            htmlFor="inflationRate"
            required
            error={errors.inflationRate}
            hint="Annual cost inflation"
          >
            <TextInput
              id="inflationRate"
              type="number"
              step="0.01"
              value={form.inflationRate}
              onChange={setField('inflationRate')}
              error={errors.inflationRate}
            />
          </Field>
          <Field
            label="Interest rate (%)"
            htmlFor="interestRate"
            required
            error={errors.interestRate}
            hint="Annual return on the reserve balance"
          >
            <TextInput
              id="interestRate"
              type="number"
              step="0.01"
              value={form.interestRate}
              onChange={setField('interestRate')}
              error={errors.interestRate}
            />
          </Field>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-5">
          <Link
            to={cancelTo}
            className="rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-60"
          >
            {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create plan'}
          </button>
        </div>
      </form>
    </div>
  );
}

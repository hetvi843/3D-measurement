// ASC 3D Takeoff — Building create/edit workflow.
//
// One component serves both /buildings/new (create) and /buildings/:id/edit (edit), keyed
// off the :id route param. Edit mode fetches the building and prefills the form. Submit
// validates client-side (rules mirror the backend DTO), POSTs/PUTs, surfaces server
// validation/conflict errors against the right fields, toasts success, and navigates to
// the detail page.

import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import { Field, TextInput, SelectInput } from '../components/ui/Field';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { buildingsApi } from '../services/resources';
import {
  BUILDING_STATUSES,
  emptyBuildingForm,
  buildingToForm,
  buildingToPayload,
  validateBuildingForm,
  mapServerErrors,
} from '../utils/buildingForm';

const KNOWN_FIELDS = Object.keys(emptyBuildingForm());

export default function BuildingForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();

  // Edit mode: load the existing building to prefill.
  const existing = useApiResource(
    () => (isEdit ? buildingsApi.get(id) : Promise.resolve(null)),
    [id]
  );

  const [form, setForm] = useState(emptyBuildingForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeded, setSeeded] = useState(!isEdit);

  // Seed the form once the building has loaded (edit mode).
  useEffect(() => {
    if (isEdit && existing.data && !seeded) {
      setForm(buildingToForm(existing.data));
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

    const clientErrors = validateBuildingForm(form);
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setErrors({});
    try {
      const payload = buildingToPayload(form);
      const saved = isEdit
        ? await buildingsApi.update(id, payload)
        : await buildingsApi.create(payload);
      toast.success(isEdit ? 'Building updated' : 'Building created');
      navigate(`/buildings/${saved.id}`);
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(err, KNOWN_FIELDS);
      setErrors(fieldErrors);
      setFormError(
        fe || 'Could not save the building. Please review the form and try again.'
      );
      toast.error(fe || 'Could not save the building');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelTo = isEdit ? `/buildings/${id}` : '/buildings';

  // Edit mode loading / load-failure states.
  if (isEdit && existing.loading && !seeded) {
    return (
      <div>
        <PageHeader title="Edit Building" />
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading building…" />
        </div>
      </div>
    );
  }
  if (isEdit && existing.error) {
    return (
      <div>
        <PageHeader title="Edit Building" />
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
        {isEdit ? 'Back to building' : 'Back to buildings'}
      </Link>

      <PageHeader
        title={isEdit ? 'Edit Building' : 'New Building'}
        description={
          isEdit
            ? 'Update the details for this building.'
            : 'Add a building to your assessment portfolio.'
        }
      />

      {formError && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {/* Building Information */}
        <FormSection title="Building Information">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Name" htmlFor="name" required error={errors.name}>
                <TextInput
                  id="name"
                  value={form.name}
                  onChange={setField('name')}
                  error={errors.name}
                  placeholder="e.g. Royal Oak Tower"
                  maxLength={255}
                />
              </Field>
            </div>
            <Field
              label="Code"
              htmlFor="code"
              error={errors.code}
              hint="Short identifier, unique within your company"
            >
              <TextInput
                id="code"
                value={form.code}
                onChange={setField('code')}
                error={errors.code}
                placeholder="e.g. ROT-01"
                maxLength={64}
              />
            </Field>
            <Field label="Status" htmlFor="status">
              <SelectInput id="status" value={form.status} onChange={setField('status')}>
                {BUILDING_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0) + s.slice(1).toLowerCase()}
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
        </FormSection>

        {/* Address Information */}
        <FormSection title="Address">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Address line 1" htmlFor="addressLine1" error={errors.addressLine1}>
                <TextInput
                  id="addressLine1"
                  value={form.addressLine1}
                  onChange={setField('addressLine1')}
                  error={errors.addressLine1}
                  maxLength={255}
                />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Address line 2" htmlFor="addressLine2" error={errors.addressLine2}>
                <TextInput
                  id="addressLine2"
                  value={form.addressLine2}
                  onChange={setField('addressLine2')}
                  error={errors.addressLine2}
                  maxLength={255}
                />
              </Field>
            </div>
            <Field label="City" htmlFor="city" error={errors.city}>
              <TextInput
                id="city"
                value={form.city}
                onChange={setField('city')}
                error={errors.city}
                maxLength={120}
              />
            </Field>
            <Field label="Region / Province" htmlFor="region" error={errors.region}>
              <TextInput
                id="region"
                value={form.region}
                onChange={setField('region')}
                error={errors.region}
                maxLength={120}
              />
            </Field>
            <Field label="Postal code" htmlFor="postalCode" error={errors.postalCode}>
              <TextInput
                id="postalCode"
                value={form.postalCode}
                onChange={setField('postalCode')}
                error={errors.postalCode}
                maxLength={20}
              />
            </Field>
            <Field
              label="Country"
              htmlFor="country"
              error={errors.country}
              hint="2-letter ISO code, e.g. US, CA"
            >
              <TextInput
                id="country"
                value={form.country}
                onChange={setField('country')}
                error={errors.country}
                placeholder="CA"
                maxLength={2}
                className="uppercase"
              />
            </Field>
          </div>
        </FormSection>

        {/* Construction Information */}
        <FormSection title="Construction">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Year built" htmlFor="yearBuilt" error={errors.yearBuilt}>
              <TextInput
                id="yearBuilt"
                type="number"
                value={form.yearBuilt}
                onChange={setField('yearBuilt')}
                error={errors.yearBuilt}
                placeholder="2008"
              />
            </Field>
            <Field label="Storeys" htmlFor="storeys" error={errors.storeys}>
              <TextInput
                id="storeys"
                type="number"
                value={form.storeys}
                onChange={setField('storeys')}
                error={errors.storeys}
                placeholder="12"
              />
            </Field>
            <Field
              label="Gross floor area"
              htmlFor="grossFloorAreaSqm"
              error={errors.grossFloorAreaSqm}
              hint="square metres"
            >
              <TextInput
                id="grossFloorAreaSqm"
                type="number"
                step="0.01"
                value={form.grossFloorAreaSqm}
                onChange={setField('grossFloorAreaSqm')}
                error={errors.grossFloorAreaSqm}
                placeholder="15000"
              />
            </Field>
          </div>
        </FormSection>

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-5">
          <Link
            to={cancelTo}
            className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitting
              ? 'Saving…'
              : isEdit
                ? 'Save changes'
                : 'Create building'}
          </button>
        </div>
      </form>
    </div>
  );
}

function FormSection({ title, children }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="mb-4 text-sm font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

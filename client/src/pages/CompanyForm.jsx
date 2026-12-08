// ASC 3D Takeoff — Company create/edit workflow (SUPER_ADMIN only).
//
// One component serves both /settings/companies/new (create) and
// /settings/companies/:id/edit (edit), keyed off the :id route param. Mirrors the backend
// DTO for instant validation, then POSTs/PUTs and surfaces server validation/conflict errors
// on the right fields.

import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import { Field, TextInput, SelectInput } from '../components/ui/Field';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { companiesApi } from '../services/resources';
import {
  COMPANY_STATUS_OPTIONS,
  emptyCompanyForm,
  companyToForm,
  companyToCreatePayload,
  companyToUpdatePayload,
  validateCompanyForm,
  mapServerErrors,
  slugify,
} from '../utils/companyForm';

const KNOWN_FIELDS = ['name', 'slug', 'status'];

export default function CompanyForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();

  const existing = useApiResource(
    () => (isEdit ? companiesApi.get(id) : Promise.resolve(null)),
    [id]
  );

  const [form, setForm] = useState(emptyCompanyForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeded, setSeeded] = useState(!isEdit);
  // Track whether the admin has manually edited the slug, so we stop auto-deriving it.
  const [slugTouched, setSlugTouched] = useState(false);

  useEffect(() => {
    if (isEdit && existing.data && !seeded) {
      setForm(companyToForm(existing.data));
      setSlugTouched(true); // never auto-rewrite an existing slug
      setSeeded(true);
    }
  }, [isEdit, existing.data, seeded]);

  const setField = (name) => (e) => {
    const { value } = e.target;
    setForm((f) => {
      const next = { ...f, [name]: value };
      // On create, keep the slug in sync with the name until the user edits the slug.
      if (name === 'name' && !isEdit && !slugTouched) next.slug = slugify(value);
      return next;
    });
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const setSlug = (e) => {
    setSlugTouched(true);
    setField('slug')(e);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const clientErrors = validateCompanyForm(form);
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setErrors({});
    try {
      if (isEdit) {
        await companiesApi.update(id, companyToUpdatePayload(form));
        toast.success('Company updated');
      } else {
        await companiesApi.create(companyToCreatePayload(form));
        toast.success('Company created');
      }
      navigate('/settings/companies');
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(err, KNOWN_FIELDS);
      setErrors(fieldErrors);
      setFormError(fe || 'Could not save the company. Please review the form and try again.');
      toast.error(fe || 'Could not save the company');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelTo = '/settings/companies';

  if (isEdit && existing.loading && !seeded) {
    return (
      <div>
        <PageHeader title="Edit Company" />
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading company…" />
        </div>
      </div>
    );
  }
  if (isEdit && existing.error) {
    return (
      <div>
        <PageHeader title="Edit Company" />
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
        Back to companies
      </Link>

      <PageHeader
        title={isEdit ? 'Edit Company' : 'New Company'}
        description={
          isEdit
            ? 'Update this company’s name, slug and status.'
            : 'Create a new company (tenant). You can add users to it afterwards.'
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
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Company details</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Company name" htmlFor="name" required error={errors.name}>
              <TextInput
                id="name"
                value={form.name}
                onChange={setField('name')}
                error={errors.name}
                maxLength={200}
                placeholder="e.g. Aquila Plumbing"
              />
            </Field>

            <Field
              label="Slug"
              htmlFor="slug"
              error={errors.slug}
              hint="URL-safe identifier. Leave blank to generate it from the name."
            >
              <TextInput
                id="slug"
                value={form.slug}
                onChange={setSlug}
                error={errors.slug}
                maxLength={80}
                placeholder="aquila-plumbing"
              />
            </Field>

            <Field label="Status" htmlFor="status" error={errors.status}>
              <SelectInput id="status" value={form.status} onChange={setField('status')} error={errors.status}>
                {COMPANY_STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </SelectInput>
            </Field>
          </div>
        </section>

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
            {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create company'}
          </button>
        </div>
      </form>
    </div>
  );
}

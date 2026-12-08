// ASC 3D Takeoff — Assessment create/edit workflow.
//
// One component serves both /assessments/new (create) and /assessments/:id/edit (edit),
// keyed off the :id route param. Edit mode fetches the assessment and prefills the form.
// Building options are loaded live (building association). Submit validates client-side
// (rules mirror the backend DTO — incl. "year or date" on create), POSTs/PUTs, surfaces
// server validation/conflict errors against the right fields, toasts success, and navigates
// to the detail page.
//
// NOTE: inspector assignment is not offered — there is no users lookup endpoint to populate
// a picker, and the DTO leaves inspectorId optional. The inspector is shown read-only on the
// detail page when the backend has one.

import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import { Field, TextInput, SelectInput } from '../components/ui/Field';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { assessmentsApi, buildingsApi } from '../services/resources';
import {
  ASSESSMENT_STATUSES,
  ASSESSMENT_TYPES,
  emptyAssessmentForm,
  assessmentToForm,
  assessmentToPayload,
  validateAssessmentForm,
  humanizeEnum,
  mapServerErrors,
} from '../utils/assessmentForm';

const KNOWN_FIELDS = Object.keys(emptyAssessmentForm());

function Textarea({ id, value, onChange, error, rows = 4, maxLength, placeholder }) {
  return (
    <textarea
      id={id}
      value={value}
      onChange={onChange}
      rows={rows}
      maxLength={maxLength}
      placeholder={placeholder}
      className={`w-full rounded-md border bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 ${
        error ? 'border-red-300 focus:ring-red-400' : 'border-input focus:ring-ring'
      }`}
    />
  );
}

export default function AssessmentForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();

  const existing = useApiResource(
    () => (isEdit ? assessmentsApi.get(id) : Promise.resolve(null)),
    [id]
  );

  const buildingsState = useApiResource(() => buildingsApi.list({ pageSize: 100 }), []);
  // Only VALID buildings belong in the picker, and each is qualified by its project — otherwise
  // every project's auto-created "Main Building" looks like a duplicate. In edit mode we keep the
  // assessment's current building even if it has since been retired.
  const allBuildings = buildingsState.data?.data ?? [];
  const buildings = allBuildings.filter((b) => {
    if (isEdit && existing.data && b.id === existing.data.buildingId) return true;
    if (b.status === 'DECOMMISSIONED') return false;
    if (b.project && b.project.status === 'ARCHIVED') return false;
    return true;
  });

  const [form, setForm] = useState(emptyAssessmentForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeded, setSeeded] = useState(!isEdit);

  useEffect(() => {
    if (isEdit && existing.data && !seeded) {
      setForm(assessmentToForm(existing.data));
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

    const clientErrors = validateAssessmentForm(form, { isEdit });
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setErrors({});
    try {
      const payload = assessmentToPayload(form);
      const saved = isEdit
        ? await assessmentsApi.update(id, payload)
        : await assessmentsApi.create(payload);
      toast.success(isEdit ? 'Assessment updated' : 'Assessment created');
      navigate(`/assessments/${saved.id}`);
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(err, KNOWN_FIELDS);
      setErrors(fieldErrors);
      setFormError(
        fe || 'Could not save the assessment. Please review the form and try again.'
      );
      toast.error(fe || 'Could not save the assessment');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelTo = isEdit ? `/assessments/${id}` : '/assessments';

  if (isEdit && existing.loading && !seeded) {
    return (
      <div>
        <PageHeader title="Edit Assessment" />
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading assessment…" />
        </div>
      </div>
    );
  }
  if (isEdit && existing.error) {
    return (
      <div>
        <PageHeader title="Edit Assessment" />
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
        {isEdit ? 'Back to assessment' : 'Back to assessments'}
      </Link>

      <PageHeader
        title={isEdit ? 'Edit Assessment' : 'New Assessment'}
        description={
          isEdit
            ? 'Update the details for this assessment.'
            : 'Record a condition assessment for a building.'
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
        {/* Identity & Schedule */}
        <FormSection title="Identity & Schedule">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label="Building"
              htmlFor="buildingId"
              required
              error={errors.buildingId}
              hint={buildingsState.error ? 'Could not load buildings' : undefined}
            >
              <SelectInput
                id="buildingId"
                value={form.buildingId}
                onChange={setField('buildingId')}
                error={errors.buildingId}
                disabled={buildingsState.loading}
              >
                <option value="">
                  {buildingsState.loading ? 'Loading…' : 'Select a building'}
                </option>
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {b.project ? ` — ${b.project.name}` : ''}
                    {b.code ? ` (${b.code})` : ''}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field
              label="Assessment year"
              htmlFor="assessmentYear"
              error={errors.assessmentYear}
              hint="Year or date is required"
            >
              <TextInput
                id="assessmentYear"
                type="number"
                value={form.assessmentYear}
                onChange={setField('assessmentYear')}
                error={errors.assessmentYear}
                placeholder={String(new Date().getFullYear())}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field
                label="Title"
                htmlFor="title"
                error={errors.title}
                hint="Defaults to “Assessment {year}” when left blank"
              >
                <TextInput
                  id="title"
                  value={form.title}
                  onChange={setField('title')}
                  error={errors.title}
                  maxLength={255}
                  placeholder="e.g. 2026 Condition Assessment"
                />
              </Field>
            </div>
            <Field label="Assessment date" htmlFor="assessmentDate" error={errors.assessmentDate}>
              <TextInput
                id="assessmentDate"
                type="date"
                value={form.assessmentDate}
                onChange={setField('assessmentDate')}
                error={errors.assessmentDate}
              />
            </Field>
            <Field label="Completed date" htmlFor="completedDate" error={errors.completedDate}>
              <TextInput
                id="completedDate"
                type="date"
                value={form.completedDate}
                onChange={setField('completedDate')}
                error={errors.completedDate}
              />
            </Field>
            <Field label="Status" htmlFor="status">
              <SelectInput id="status" value={form.status} onChange={setField('status')}>
                {ASSESSMENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {humanizeEnum(s)}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Type" htmlFor="assessmentType">
              <SelectInput
                id="assessmentType"
                value={form.assessmentType}
                onChange={setField('assessmentType')}
              >
                {ASSESSMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {humanizeEnum(t)}
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
        </FormSection>

        {/* Findings & Condition */}
        <FormSection title="Findings & Condition">
          <div className="grid grid-cols-1 gap-4">
            <Field
              label="Overall condition"
              htmlFor="overallCondition"
              error={errors.overallCondition}
              hint="1 (poor) – 5 (excellent)"
            >
              <SelectInput
                id="overallCondition"
                value={form.overallCondition}
                onChange={setField('overallCondition')}
                error={errors.overallCondition}
                className="sm:max-w-[12rem]"
              >
                <option value="">—</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Summary" htmlFor="summary" error={errors.summary}>
              <Textarea
                id="summary"
                value={form.summary}
                onChange={setField('summary')}
                error={errors.summary}
                maxLength={5000}
                placeholder="High-level summary of this assessment…"
              />
            </Field>
            <Field label="Findings" htmlFor="findings" error={errors.findings}>
              <Textarea
                id="findings"
                value={form.findings}
                onChange={setField('findings')}
                error={errors.findings}
                rows={5}
                maxLength={20000}
                placeholder="Detailed findings…"
              />
            </Field>
            <Field label="Recommendations" htmlFor="recommendations" error={errors.recommendations}>
              <Textarea
                id="recommendations"
                value={form.recommendations}
                onChange={setField('recommendations')}
                error={errors.recommendations}
                rows={5}
                maxLength={20000}
                placeholder="Recommended actions…"
              />
            </Field>
          </div>
        </FormSection>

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
            {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create assessment'}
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

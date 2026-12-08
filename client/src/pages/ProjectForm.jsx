// ASC 3D Takeoff — Project create/edit workflow.
//
// One component serves both /projects/new (create) and /projects/:id/edit (edit), keyed
// off the :id route param. Edit mode fetches the project and prefills the form. Submit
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
import { projectsApi } from '../services/resources';
import {
  PROJECT_STATUSES,
  emptyProjectForm,
  projectToForm,
  projectToPayload,
  validateProjectForm,
  mapServerErrors,
} from '../utils/projectForm';

const KNOWN_FIELDS = Object.keys(emptyProjectForm());

export default function ProjectForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();

  // Edit mode: load the existing project to prefill.
  const existing = useApiResource(
    () => (isEdit ? projectsApi.get(id) : Promise.resolve(null)),
    [id]
  );

  const [form, setForm] = useState(emptyProjectForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeded, setSeeded] = useState(!isEdit);

  // Seed the form once the project has loaded (edit mode).
  useEffect(() => {
    if (isEdit && existing.data && !seeded) {
      setForm(projectToForm(existing.data));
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

    const clientErrors = validateProjectForm(form);
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setErrors({});
    try {
      const payload = projectToPayload(form);
      const saved = isEdit
        ? await projectsApi.update(id, payload)
        : await projectsApi.create(payload);
      toast.success(isEdit ? 'Project updated' : 'Project created');
      navigate(`/projects/${saved.id}`);
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(err, KNOWN_FIELDS);
      setErrors(fieldErrors);
      setFormError(
        fe || 'Could not save the project. Please review the form and try again.'
      );
      toast.error(fe || 'Could not save the project');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelTo = isEdit ? `/projects/${id}` : '/projects';

  // Edit mode loading / load-failure states.
  if (isEdit && existing.loading && !seeded) {
    return (
      <div>
        <PageHeader title="Edit Project" />
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading project…" />
        </div>
      </div>
    );
  }
  if (isEdit && existing.error) {
    return (
      <div>
        <PageHeader title="Edit Project" />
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
        {isEdit ? 'Back to project' : 'Back to projects'}
      </Link>

      <PageHeader
        title={isEdit ? 'Edit Project' : 'New Project'}
        description={
          isEdit
            ? 'Update the details for this project.'
            : 'Create a project to organize drawings, rooms, measurements, exports and assets.'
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
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Project Information</h2>
          <div className="grid grid-cols-1 gap-4">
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
            <Field
              label="Description"
              htmlFor="description"
              error={errors.description}
              hint="Optional context for this project"
            >
              <textarea
                id="description"
                value={form.description}
                onChange={setField('description')}
                rows={4}
                maxLength={2000}
                className={`w-full rounded-md border bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 ${
                  errors.description
                    ? 'border-red-300 focus:ring-red-400'
                    : 'border-input focus:ring-ring'
                }`}
              />
            </Field>
            <Field label="Status" htmlFor="status">
              <SelectInput id="status" value={form.status} onChange={setField('status')}>
                {PROJECT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0) + s.slice(1).toLowerCase()}
                  </option>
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
            {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create project'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ASC 3D Takeoff — create-project gate for the 3D Takeoff workflow.
//
// Product direction: Projects are the parent object. Before a user can enter the 3D
// Takeoff tool they must Create a Project → enter a Project Name → Save it. The project is
// persisted to the database (POST /api/projects) and the returned record becomes the
// active project the takeoff session is scoped to. Only after a successful save does the
// caller proceed (onReady).

import React, { useEffect, useState } from 'react';
import { FolderPlus, Loader2, AlertCircle, Ruler, FolderOpen, ArrowRight } from 'lucide-react';
import useStore from '../store/useStore';
import { projectsApi } from '../services/resources';
import {
  emptyProjectForm,
  projectToPayload,
  validateProjectForm,
  mapServerErrors,
} from '../utils/projectForm';

const KNOWN_FIELDS = Object.keys(emptyProjectForm());

export default function CreateProjectGate({ onReady }) {
  const setActiveProject = useStore((s) => s.setActiveProject);

  const [form, setForm] = useState(emptyProjectForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  // Existing projects to OPEN (Task 8): reaching the takeoff without an active project must
  // not force creating a new one — the user can pick a project they already have.
  const [projects, setProjects] = useState(null); // null = loading, [] = none
  useEffect(() => {
    let cancelled = false;
    projectsApi
      .list({ pageSize: 50, sortBy: 'updatedAt', sortOrder: 'desc' })
      .then((res) => {
        if (!cancelled) setProjects(Array.isArray(res?.data) ? res.data : []);
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openProject = (project) => {
    setActiveProject(project);
    onReady?.(project);
  };

  const setField = (name) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;

    const clientErrors = validateProjectForm(form);
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError(null);
      return;
    }

    setSaving(true);
    setFormError(null);
    setErrors({});
    try {
      const saved = await projectsApi.create(projectToPayload(form));
      // Bind the takeoff session to the saved project, then continue.
      setActiveProject(saved);
      onReady?.(saved);
    } catch (err) {
      const status = err?.response?.status;
      const { fieldErrors, formError: fe } = mapServerErrors(err, KNOWN_FIELDS);
      setErrors(fieldErrors);
      setFormError(
        status === 403
          ? 'You do not have permission to create a project. Ask a company admin or inspector.'
          : fe || 'Could not save the project. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-full bg-slate-50">
      <main className="mx-auto max-w-screen-2xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="mx-auto mb-8 max-w-lg text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Ruler className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Start a 3D Takeoff
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Every takeoff belongs to a project. Open an existing project or create a new one —
            your drawings, rooms, measurements and exports are organized under it.
          </p>
        </div>

        <div className="mx-auto grid max-w-4xl grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Open an existing project */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FolderOpen className="h-4 w-4 text-slate-500" />
              Open an existing project
            </h2>
            <p className="mb-4 text-xs text-slate-500">Pick up where you left off.</p>

            {projects === null ? (
              <div className="flex items-center gap-2 py-8 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading projects…
              </div>
            ) : projects.length === 0 ? (
              <div className="rounded-md border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center text-sm text-slate-500">
                No projects yet. Create your first one on the right.
              </div>
            ) : (
              <ul className="max-h-80 space-y-1 overflow-auto">
                {projects.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => openProject(p)}
                      className="group flex w-full items-center justify-between gap-3 rounded-lg border border-slate-100 px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-slate-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-slate-900">{p.name}</span>
                        {p.description && (
                          <span className="block truncate text-xs text-slate-500">{p.description}</span>
                        )}
                      </span>
                      <ArrowRight className="h-4 w-4 flex-shrink-0 text-slate-300 transition-colors group-hover:text-primary" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Create a new project */}
          <form
            onSubmit={handleSave}
            noValidate
            className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FolderPlus className="h-4 w-4 text-slate-500" />
              Create a new project
            </h2>

            {formError && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <label htmlFor="project-name" className="mb-1.5 block text-sm font-medium text-slate-700">
              Project name
              <span className="ml-0.5 text-red-500">*</span>
            </label>
            <input
              id="project-name"
              type="text"
              value={form.name}
              onChange={setField('name')}
              autoFocus
              placeholder="e.g. Royal Oak Tower"
              maxLength={255}
              className={`w-full rounded-md border bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 ${
                errors.name ? 'border-red-300 focus:ring-red-400' : 'border-input focus:ring-ring'
              }`}
            />
            {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name}</p>}

            <label
              htmlFor="project-description"
              className="mb-1.5 mt-4 block text-sm font-medium text-slate-700"
            >
              Description
              <span className="ml-1 font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="project-description"
              value={form.description}
              onChange={setField('description')}
              rows={3}
              maxLength={2000}
              placeholder="Short context for this project"
              className={`w-full rounded-md border bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 ${
                errors.description
                  ? 'border-red-300 focus:ring-red-400'
                  : 'border-input focus:ring-ring'
              }`}
            />
            {errors.description && (
              <p className="mt-1 text-xs text-red-600">{errors.description}</p>
            )}

            <button
              type="submit"
              disabled={saving}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderPlus className="h-4 w-4" />}
              {saving ? 'Saving project…' : 'Save project & continue'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}

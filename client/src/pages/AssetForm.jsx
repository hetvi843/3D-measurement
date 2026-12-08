// ASC 3D Takeoff — Asset create/edit workflow (Sprint 2, Task 12).
//
// One component serves both /assets/new and /assets/:id/edit. Assets belong to a PROJECT
// (optional); Manufacturer is REQUIRED and chosen from a searchable dropdown; Category, Asset
// Type and Condition are optional, configurable lookups. All reference data is loaded live
// from the API (never hardcoded) — the lookups are managed in Settings → Asset Configuration.

import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, ChevronDown, Search, Settings2 } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import { Field, TextInput, SelectInput } from '../components/ui/Field';
import { useApiResource } from '../hooks/useApiResource';
import useBuildingElementTypes from '../hooks/useBuildingElementTypes';
import { useToast } from '../context/ToastContext';
import { assetsApi, assetLookupsApi, projectsApi } from '../services/resources';
import {
  ASSET_STATUSES,
  ASSET_PRIORITIES,
  emptyAssetForm,
  assetToForm,
  assetToPayload,
  validateAssetForm,
  humanizeEnum,
  mapServerErrors,
} from '../utils/assetForm';

const KNOWN_FIELDS = Object.keys(emptyAssetForm());

export default function AssetForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();

  const existing = useApiResource(
    () => (isEdit ? assetsApi.get(id) : Promise.resolve(null)),
    [id]
  );

  // Reference data (live). Lookups come from the configurable /asset-lookups endpoints.
  const projectsState = useApiResource(() => projectsApi.list({ pageSize: 100, sortBy: 'name', sortOrder: 'asc' }), []);
  const categoriesState = useApiResource(() => assetLookupsApi.list('categories'), []);
  const typesState = useApiResource(() => assetLookupsApi.list('types'), []);
  const conditionsState = useApiResource(() => assetLookupsApi.list('conditions'), []);
  const manufacturersState = useApiResource(() => assetLookupsApi.list('manufacturers'), []);
  // Shared building ontology (measurements + assets consume the same source of truth).
  const { types: elementTypes, subtypesFor } = useBuildingElementTypes();

  const projects = projectsState.data?.data ?? [];
  const categories = categoriesState.data ?? [];
  const types = typesState.data ?? [];
  const conditions = conditionsState.data ?? [];
  const manufacturers = manufacturersState.data ?? [];

  const [form, setForm] = useState(emptyAssetForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeded, setSeeded] = useState(!isEdit);

  useEffect(() => {
    if (isEdit && existing.data && !seeded) {
      setForm(assetToForm(existing.data));
      setSeeded(true);
    }
  }, [isEdit, existing.data, seeded]);

  const setField = (name) => (e) => {
    const value = e && e.target ? e.target.value : e;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const clientErrors = validateAssetForm(form);
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setErrors({});
    try {
      const payload = assetToPayload(form);
      const saved = isEdit
        ? await assetsApi.update(id, payload)
        : await assetsApi.create(payload);
      toast.success(isEdit ? 'Asset updated' : 'Asset created');
      navigate(`/assets/${saved.id}`);
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(err, KNOWN_FIELDS);
      setErrors(fieldErrors);
      setFormError(fe || 'Could not save the asset. Please review the form and try again.');
      toast.error(fe || 'Could not save the asset');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelTo = isEdit ? `/assets/${id}` : '/assets';

  if (isEdit && existing.loading && !seeded) {
    return (
      <div>
        <PageHeader title="Edit Asset" />
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading asset…" />
        </div>
      </div>
    );
  }
  if (isEdit && existing.error) {
    return (
      <div>
        <PageHeader title="Edit Asset" />
        <ErrorState error={existing.error} onRetry={existing.reload} />
      </div>
    );
  }

  const optional = (label) => `${label} (optional)`;

  return (
    <div className="mx-auto max-w-3xl">
      <Link to={cancelTo} className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" />
        {isEdit ? 'Back to asset' : 'Back to assets'}
      </Link>

      <PageHeader
        title={isEdit ? 'Edit Asset' : 'New Asset'}
        description={isEdit ? 'Update the details for this asset.' : 'Record an asset in your portfolio.'}
      />

      {formError && (
        <div role="alert" className="mb-5 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {/* Classification */}
        <FormSection title="Classification">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Name" htmlFor="name" required error={errors.name}>
                <TextInput id="name" value={form.name} onChange={setField('name')} error={errors.name} placeholder="e.g. Rooftop Boiler #1" maxLength={255} />
              </Field>
            </div>

            <Field label={optional('Project')} htmlFor="projectId" error={errors.projectId} hint={projectsState.error ? 'Could not load projects' : undefined}>
              <SelectInput id="projectId" value={form.projectId} onChange={setField('projectId')} error={errors.projectId} disabled={projectsState.loading}>
                <option value="">{projectsState.loading ? 'Loading…' : 'No project'}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </SelectInput>
            </Field>

            <LookupField
              label={optional('Category')}
              id="categoryId"
              value={form.categoryId}
              onChange={setField('categoryId')}
              options={categories}
              state={categoriesState}
              error={errors.categoryId}
            />
            <LookupField
              label={optional('Asset type')}
              id="assetTypeId"
              value={form.assetTypeId}
              onChange={setField('assetTypeId')}
              options={types}
              state={typesState}
              error={errors.assetTypeId}
            />
            <LookupField
              label={optional('Condition')}
              id="assetConditionId"
              value={form.assetConditionId}
              onChange={setField('assetConditionId')}
              options={conditions}
              state={conditionsState}
              error={errors.assetConditionId}
            />

            {/* Shared building ontology (Task 3) — same source of truth as measurements. */}
            <Field label={optional('Building element')} htmlFor="buildingElementTypeId">
              <SelectInput
                id="buildingElementTypeId"
                value={form.buildingElementTypeId}
                onChange={(e) => {
                  // Changing the element type clears the subtype (subtypes are scoped to a type).
                  setField('buildingElementTypeId')(e);
                  setField('buildingElementSubtypeId')({ target: { value: '' } });
                }}
              >
                <option value="">No element</option>
                {elementTypes.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </SelectInput>
            </Field>
            {form.buildingElementTypeId && subtypesFor(form.buildingElementTypeId).length > 0 && (
              <Field label={optional('Subtype')} htmlFor="buildingElementSubtypeId">
                <SelectInput
                  id="buildingElementSubtypeId"
                  value={form.buildingElementSubtypeId}
                  onChange={setField('buildingElementSubtypeId')}
                >
                  <option value="">No subtype</option>
                  {subtypesFor(form.buildingElementTypeId).map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </SelectInput>
              </Field>
            )}

            <Field label="Status" htmlFor="status">
              <SelectInput id="status" value={form.status} onChange={setField('status')}>
                {ASSET_STATUSES.map((s) => (<option key={s} value={s}>{humanizeEnum(s)}</option>))}
              </SelectInput>
            </Field>
            <Field label="Priority" htmlFor="priority">
              <SelectInput id="priority" value={form.priority} onChange={setField('priority')}>
                {ASSET_PRIORITIES.map((p) => (<option key={p} value={p}>{humanizeEnum(p)}</option>))}
              </SelectInput>
            </Field>
          </div>
        </FormSection>

        {/* Identification */}
        <FormSection title="Identification">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Manufacturer" htmlFor="manufacturerId" required error={errors.manufacturerId}>
                <SearchableSelect
                  id="manufacturerId"
                  value={form.manufacturerId}
                  onChange={(v) => setField('manufacturerId')(v)}
                  options={manufacturers}
                  loading={manufacturersState.loading}
                  error={errors.manufacturerId}
                  placeholder="Search manufacturers…"
                  emptyHint={
                    !manufacturersState.loading && manufacturers.length === 0 ? (
                      <span className="flex items-center gap-1.5">
                        <Settings2 className="h-3.5 w-3.5" />
                        No manufacturers yet — add them in{' '}
                        <Link to="/settings/asset-config" className="font-medium text-primary hover:underline">
                          Settings → Asset Configuration
                        </Link>
                      </span>
                    ) : null
                  }
                />
              </Field>
            </div>
            <Field label={optional('Model')} htmlFor="modelNumber" error={errors.modelNumber}>
              <TextInput id="modelNumber" value={form.modelNumber} onChange={setField('modelNumber')} error={errors.modelNumber} maxLength={255} />
            </Field>
            <Field label={optional('Serial number')} htmlFor="serialNumber" error={errors.serialNumber}>
              <TextInput id="serialNumber" value={form.serialNumber} onChange={setField('serialNumber')} error={errors.serialNumber} maxLength={255} />
            </Field>
            <Field label={optional('Location')} htmlFor="location" error={errors.location} hint="e.g. Roof — north wing, Boiler room B2">
              <TextInput id="location" value={form.location} onChange={setField('location')} error={errors.location} maxLength={255} />
            </Field>
          </div>
        </FormSection>

        {/* Lifecycle & Condition */}
        <FormSection title="Lifecycle & Condition">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={optional('Installation date')} htmlFor="installDate" error={errors.installDate}>
              <TextInput id="installDate" type="date" value={form.installDate} onChange={setField('installDate')} error={errors.installDate} />
            </Field>
            <Field label={optional('Warranty expiry')} htmlFor="warrantyExpiry" error={errors.warrantyExpiry}>
              <TextInput id="warrantyExpiry" type="date" value={form.warrantyExpiry} onChange={setField('warrantyExpiry')} error={errors.warrantyExpiry} />
            </Field>
            <Field label={optional('Expected life')} htmlFor="expectedLifeYears" error={errors.expectedLifeYears} hint="years">
              <TextInput id="expectedLifeYears" type="number" min="1" max="150" value={form.expectedLifeYears} onChange={setField('expectedLifeYears')} error={errors.expectedLifeYears} placeholder="20" />
            </Field>
            <Field label={optional('Condition rating')} htmlFor="conditionRating" error={errors.conditionRating} hint="1 (worst) – 5 (best)">
              <SelectInput id="conditionRating" value={form.conditionRating} onChange={setField('conditionRating')} error={errors.conditionRating}>
                <option value="">—</option>
                {[1, 2, 3, 4, 5].map((n) => (<option key={n} value={n}>{n}</option>))}
              </SelectInput>
            </Field>
          </div>
        </FormSection>

        {/* Financial */}
        <FormSection title="Financial">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={optional('Replacement cost')} htmlFor="replacementCost" error={errors.replacementCost} hint="estimated, in your currency">
              <TextInput id="replacementCost" type="number" step="0.01" min="0" value={form.replacementCost} onChange={setField('replacementCost')} error={errors.replacementCost} placeholder="15000" />
            </Field>
          </div>
        </FormSection>

        {/* Notes */}
        <FormSection title="Notes">
          <Field label={optional('Notes')} htmlFor="notes" error={errors.notes}>
            <textarea
              id="notes"
              value={form.notes}
              onChange={setField('notes')}
              rows={4}
              maxLength={5000}
              className={`w-full rounded-md border bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 ${errors.notes ? 'border-red-300 focus:ring-red-400' : 'border-input focus:ring-ring'}`}
              placeholder="Anything worth recording about this asset…"
            />
          </Field>
        </FormSection>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-5">
          <Link to={cancelTo} className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Cancel
          </Link>
          <button type="submit" disabled={submitting} className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60">
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create asset'}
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

// A plain <select> for an optional configurable lookup.
function LookupField({ label, id, value, onChange, options, state, error }) {
  return (
    <Field label={label} htmlFor={id} error={error} hint={state.error ? 'Could not load' : undefined}>
      <SelectInput id={id} value={value} onChange={onChange} error={error} disabled={state.loading}>
        <option value="">{state.loading ? 'Loading…' : 'None'}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </SelectInput>
    </Field>
  );
}

// Lightweight searchable single-select (combobox) used for the required Manufacturer field.
// Type to filter; click an option to select. Self-contained (no external combobox dependency).
function SearchableSelect({ id, value, onChange, options, loading, error, placeholder, emptyHint }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef(null);

  const selected = options.find((o) => o.id === value) || null;

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const filtered = query.trim()
    ? options.filter((o) => o.name.toLowerCase().includes(query.trim().toLowerCase()))
    : options;

  const pick = (opt) => {
    onChange(opt.id);
    setQuery('');
    setOpen(false);
  };

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        id={id}
        onClick={() => setOpen((o) => !o)}
        disabled={loading}
        className={`flex w-full items-center justify-between rounded-md border bg-background px-3.5 py-2.5 text-left text-sm focus:outline-none focus:ring-2 ${
          error ? 'border-red-300 focus:ring-red-400' : 'border-input focus:ring-ring'
        } disabled:opacity-60`}
      >
        <span className={selected ? 'text-slate-900' : 'text-slate-400'}>
          {loading ? 'Loading…' : selected ? selected.name : 'Select a manufacturer'}
        </span>
        <ChevronDown className="h-4 w-4 text-slate-400" />
      </button>

      {open && (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              className="w-full bg-transparent text-sm focus:outline-none"
            />
          </div>
          <ul className="max-h-56 overflow-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-xs text-slate-500">{emptyHint || 'No matches'}</li>
            ) : (
              filtered.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => pick(o)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                      o.id === value ? 'bg-primary/5 font-medium text-primary' : 'text-slate-700'
                    }`}
                  >
                    {o.name}
                    {o.isGlobal && <span className="text-[10px] uppercase text-slate-400">global</span>}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

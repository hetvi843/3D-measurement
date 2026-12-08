// ASC 3D Takeoff — Settings → Asset Configuration (Sprint 2, Task 12).
//
// Tenant-configurable CRUD for the asset lookups that back the asset form (Categories, Types,
// Conditions, Manufacturers) and for the shared building ontology. No hardcoded lists anywhere —
// everything here is data. A tenant creates/edits/deletes its own rows; global (shared) rows
// belong to the platform, and for kinds that support it (Building Element Types, TASK 3) a
// company may additionally RENAME them for itself and UNPUBLISH them — never delete them, so
// the measurements, assets and reports already classified with them are untouched. One generic
// manager drives every kind from a field config.

import React, { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Loader2, X, Eye, EyeOff } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import { Field, TextInput } from '../components/ui/Field';
import ColorPicker from '../components/ui/ColorPicker';
import { useToast } from '../context/ToastContext';
import { assetLookupsApi } from '../services/resources';
import { mapServerErrors } from '../utils/assetForm';
import { DEFAULT_COLOR, colorNameOf } from '../utils/colorPalette';

const KINDS = [
  {
    key: 'categories',
    label: 'Categories',
    singular: 'category',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'code', label: 'Code', required: true },
      { name: 'description', label: 'Description' },
      { name: 'defaultUsefulLifeYrs', label: 'Default life (yrs)', type: 'number' },
    ],
  },
  {
    key: 'types',
    label: 'Types',
    singular: 'type',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'code', label: 'Code', required: true },
      { name: 'description', label: 'Description' },
    ],
  },
  {
    key: 'conditions',
    label: 'Conditions',
    singular: 'condition',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'code', label: 'Code', required: true },
      { name: 'description', label: 'Description' },
      { name: 'rank', label: 'Rank', type: 'number' },
    ],
  },
  {
    key: 'manufacturers',
    label: 'Manufacturers',
    singular: 'manufacturer',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'website', label: 'Website' },
      { name: 'notes', label: 'Notes' },
    ],
  },
  // ---- Building ontology (Category → Element Type → Subtype) -----------------
  // The ONE shared classification used by measurements, assets, assessments, reserve funds,
  // reports and exports. Configure it once here; it flows everywhere.
  {
    key: 'building-categories',
    label: 'Building Categories',
    singular: 'building category',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'code', label: 'Code', required: true },
      { name: 'color', label: 'Colour', type: 'color' },
      { name: 'icon', label: 'Icon' },
      { name: 'displayOrder', label: 'Order', type: 'number' },
      { name: 'active', label: 'Active', type: 'checkbox' },
    ],
  },
  {
    key: 'building-elements',
    label: 'Building Element Types',
    singular: 'building element type',
    // The shared (global) element types are seeded platform-wide, so a company cannot rewrite
    // them — but it CAN record its own display name and published state against them (TASK 3).
    // These are the fields the API accepts for a shared row; the edit form narrows to them and
    // the id never changes, so existing measurements keep resolving. Mirrors
    // lookup.config.js → 'building-elements'.overrides.fields.
    overridableFields: ['name', 'active'],
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'code', label: 'Code', required: true },
      { name: 'buildingCategoryId', label: 'Category', type: 'select', optionsKind: 'building-categories' },
      { name: 'color', label: 'Colour', type: 'color' },
      { name: 'icon', label: 'Icon' },
      // The other names this element goes by. This is what lets a drawing that says "EL", a
      // legend that expands it to "Elevator", and an ontology that calls it "Lift" all resolve
      // to the same building element — as CONFIGURATION, not as a synonym list buried in code.
      // The AI classifier reads these; adding a regional term never needs a deployment.
      {
        name: 'aliases',
        label: 'Also known as',
        type: 'list',
        hint: 'Comma-separated. The AI matches drawing labels against these, e.g. "elevator, el, lift shaft".',
      },
      { name: 'displayOrder', label: 'Order', type: 'number' },
      { name: 'active', label: 'Active', type: 'checkbox' },
    ],
  },
  {
    key: 'building-element-subtypes',
    label: 'Building Subtypes',
    singular: 'building subtype',
    // Subtypes are scoped to a parent element type: pick the type, then manage its subtypes.
    parentKind: 'building-elements',
    parentField: 'buildingElementTypeId',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'code', label: 'Code', required: true },
      { name: 'displayOrder', label: 'Order', type: 'number' },
      { name: 'active', label: 'Active', type: 'checkbox' },
    ],
  },
];

export default function AssetConfig() {
  const [active, setActive] = useState('categories');
  const kind = KINDS.find((k) => k.key === active);

  return (
    <div>
      <PageHeader
        title="Asset Configuration"
        description="Manage the categories, types, conditions, manufacturers and building element types. Building element types are the shared vocabulary used to classify both measurements (3D Takeoff) and assets."
      />

      <div className="mb-5 flex flex-wrap gap-1 border-b border-slate-200">
        {KINDS.map((k) => (
          <button
            key={k.key}
            type="button"
            onClick={() => setActive(k.key)}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              active === k.key
                ? 'border-primary text-primary'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>

      <LookupManager key={kind.key} kind={kind} />
    </div>
  );
}

function emptyValues(kind) {
  return Object.fromEntries(
    kind.fields.map((f) => {
      if (f.type === 'color') return [f.name, DEFAULT_COLOR.hex]; // a colour is always set
      if (f.type === 'checkbox') return [f.name, true]; // default active
      if (f.type === 'number') return [f.name, '0'];
      return [f.name, ''];
    })
  );
}

function LookupManager({ kind }) {
  const toast = useToast();
  const [items, setItems] = useState(null); // null = loading
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // null | 'new' | id
  // The fields the OPEN form may write. A shared (global) row narrows this to the overridable
  // set — the company renames/unpublishes it for itself and leaves everyone else's copy alone.
  const [formFields, setFormFields] = useState(kind.fields);
  const [values, setValues] = useState(emptyValues(kind));
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  // Parent-scoped lookups (e.g. subtypes under an element type): the chosen parent id.
  const [parentId, setParentId] = useState('');
  const [parents, setParents] = useState([]);
  // Options for `type:'select'` fields, keyed by the field's optionsKind.
  const [optionSets, setOptionSets] = useState({});

  // Load the parent picker (for a parent-scoped kind) and any select-field option lists once.
  useEffect(() => {
    if (kind.parentKind) {
      assetLookupsApi.list(kind.parentKind).then((rows) => setParents(rows || [])).catch(() => setParents([]));
    }
    const selectKinds = [...new Set(kind.fields.filter((f) => f.optionsKind).map((f) => f.optionsKind))];
    selectKinds.forEach((k) => {
      assetLookupsApi.list(k).then((rows) => setOptionSets((s) => ({ ...s, [k]: rows || [] })));
    });
  }, [kind.key, kind.parentKind]);

  const load = () => {
    // A parent-scoped kind shows nothing until a parent is picked.
    if (kind.parentField && !parentId) {
      setItems([]);
      return;
    }
    setItems(null);
    setError(null);
    assetLookupsApi
      .list(kind.key, kind.parentField ? parentId : null)
      .then(setItems)
      .catch((e) => {
        setError(e);
        setItems([]);
      });
  };
  useEffect(load, [kind.key, parentId]);

  // The row the form is currently open on ('new' has none) — the form uses it to explain when an
  // edit will be recorded as this company's own override of a shared row.
  const editingItem =
    editing && editing !== 'new' ? (items || []).find((it) => it.id === editing) || null : null;

  // Which fields an item may be edited through: its own rows in full, a shared row only through
  // the overridable subset. `null` = this item cannot be edited here at all.
  const editableFields = (item) => {
    if (!item.isGlobal) return kind.fields;
    if (!kind.overridableFields) return null;
    return kind.fields.filter((f) => kind.overridableFields.includes(f.name));
  };

  const startCreate = () => {
    setFormFields(kind.fields);
    setValues(emptyValues(kind));
    setFieldErrors({});
    setEditing('new');
  };
  const startEdit = (item) => {
    const fields = editableFields(item);
    if (!fields) return;
    setFormFields(fields);
    const v = {};
    for (const f of kind.fields) {
      if (f.type === 'checkbox') v[f.name] = item[f.name] !== false;
      // A list field (aliases) is stored as an array and edited as a comma-separated line — the
      // server accepts either form, so the round-trip is lossless.
      else if (f.type === 'list') v[f.name] = Array.isArray(item[f.name]) ? item[f.name].join(', ') : '';
      else v[f.name] = item[f.name] == null ? '' : String(item[f.name]);
    }
    setValues(v);
    setFieldErrors({});
    setEditing(item.id);
  };
  const cancel = () => {
    setEditing(null);
    setFormFields(kind.fields);
    setFieldErrors({});
  };

  const buildPayload = () => {
    const out = {};
    for (const f of formFields) {
      if (f.type === 'checkbox') {
        out[f.name] = Boolean(values[f.name]);
        continue;
      }
      const raw = (values[f.name] ?? '').toString().trim();
      if (raw === '') {
        if (editing !== 'new') out[f.name] = null; // allow clearing on edit
        continue;
      }
      out[f.name] = f.type === 'number' ? Number(raw) : raw;
    }
    // Parent-scoped kinds carry their parent id on create.
    if (kind.parentField && parentId) out[kind.parentField] = parentId;
    return out;
  };

  const validate = () => {
    const errs = {};
    for (const f of formFields) {
      if (f.type === 'checkbox') continue;
      if (f.required && !(values[f.name] ?? '').toString().trim()) errs[f.name] = `${f.label} is required`;
    }
    return errs;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const errs = validate();
    if (Object.keys(errs).length) {
      setFieldErrors(errs);
      return;
    }
    setSaving(true);
    try {
      const payload = buildPayload();
      if (editing === 'new') {
        const created = await assetLookupsApi.create(kind.key, payload);
        setItems((list) => [...(list || []), created].sort((a, b) => a.name.localeCompare(b.name)));
        toast.success(`${cap(kind.singular)} added`);
      } else {
        const updated = await assetLookupsApi.update(kind.key, editing, payload);
        setItems((list) => (list || []).map((it) => (it.id === editing ? updated : it)));
        toast.success(`${cap(kind.singular)} updated`);
      }
      setEditing(null);
    } catch (err) {
      const { fieldErrors: fe, formError } = mapServerErrors(err, kind.fields.map((f) => f.name));
      setFieldErrors(fe);
      toast.error(formError || `Could not save the ${kind.singular}`);
    } finally {
      setSaving(false);
    }
  };

  // Unpublish / publish. A one-click write of the SAME `active` flag the form edits, so there is
  // no second code path: unpublished elements stay in the database, stay attached to every
  // measurement already classified with them, and simply stop being offered for new ones.
  const togglePublished = async (item) => {
    setBusyId(item.id);
    try {
      const updated = await assetLookupsApi.update(kind.key, item.id, { active: item.active === false });
      setItems((list) => (list || []).map((it) => (it.id === item.id ? updated : it)));
      toast.success(`${cap(kind.singular)} ${updated.active === false ? 'unpublished' : 'published'}`);
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || `Could not update the ${kind.singular}`);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Delete ${kind.singular} “${item.name}”? This cannot be undone.`)) return;
    setBusyId(item.id);
    try {
      await assetLookupsApi.remove(kind.key, item.id);
      setItems((list) => (list || []).filter((it) => it.id !== item.id));
      toast.success(`${cap(kind.singular)} deleted`);
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || `Could not delete the ${kind.singular}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold text-slate-900">{kind.label}</h2>
          {/* Parent picker for a parent-scoped lookup (e.g. subtypes under an element type). */}
          {kind.parentKind && (
            <select
              value={parentId}
              onChange={(e) => {
                setParentId(e.target.value);
                setEditing(null);
              }}
              className="rounded-md border border-input bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="">Select an element type…</option>
              {parents.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {editing == null && (!kind.parentField || parentId) && (
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            Add {kind.singular}
          </button>
        )}
      </div>

      {editing != null && (
        <form onSubmit={submit} className="border-b border-slate-200 bg-slate-50/60 p-5">
          {editingItem?.isGlobal && (
            <p className="mb-4 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500">
              This is a shared {kind.singular} used across the platform. You can rename it and
              unpublish it for your company — existing measurements, assets and reports keep
              working, because the element itself is unchanged.
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {formFields.map((f) => (
              <Field
                key={f.name}
                label={f.label}
                htmlFor={`f-${f.name}`}
                required={f.required}
                hint={f.hint}
                error={fieldErrors[f.name]}
              >
                {f.type === 'checkbox' ? (
                  <label className="flex items-center gap-2 py-1.5 text-sm text-slate-700">
                    <input
                      id={`f-${f.name}`}
                      type="checkbox"
                      checked={Boolean(values[f.name])}
                      onChange={(e) => setValues((s) => ({ ...s, [f.name]: e.target.checked }))}
                      className="h-4 w-4"
                    />
                    {f.label}
                  </label>
                ) : f.type === 'select' ? (
                  <select
                    id={`f-${f.name}`}
                    value={values[f.name] || ''}
                    onChange={(e) => setValues((s) => ({ ...s, [f.name]: e.target.value }))}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="">— None —</option>
                    {(optionSets[f.optionsKind] || []).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                ) : f.type === 'color' ? (
                  // The approved palette, not a free hex field: an element type's colour is what
                  // every measurement classified with it inherits, so it has to carry a name the
                  // spreadsheet and the printed drawing can share (TASK 2).
                  <ColorPicker
                    id={`f-${f.name}`}
                    value={values[f.name]}
                    onChange={(c) => setValues((s) => ({ ...s, [f.name]: c.hex }))}
                  />
                ) : (
                  <TextInput
                    id={`f-${f.name}`}
                    type={f.type === 'number' ? 'number' : 'text'}
                    value={values[f.name]}
                    onChange={(e) => {
                      const v = e.target.value;
                      setValues((s) => ({ ...s, [f.name]: v }));
                      setFieldErrors((s) => (s[f.name] ? { ...s, [f.name]: undefined } : s));
                    }}
                    error={fieldErrors[f.name]}
                  />
                )}
              </Field>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-end gap-2">
            <button type="button" onClick={cancel} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <X className="h-4 w-4" /> Cancel
            </button>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {editing === 'new' ? 'Add' : 'Save'}
            </button>
          </div>
        </form>
      )}

      {items == null ? (
        <div className="flex items-center gap-2 px-5 py-10 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : items.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-slate-500">
          {error ? 'Could not load.' : `No ${kind.label.toLowerCase()} yet. Add your first one.`}
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((it) => (
            <li key={it.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {it.color && (
                    <span
                      className="inline-block h-3.5 w-3.5 flex-shrink-0 rounded-sm border border-black/10"
                      style={{ backgroundColor: it.color }}
                      title={colorNameOf(it.color)}
                    />
                  )}
                  <span className="truncate text-sm font-medium text-slate-900">{it.name}</span>
                  {it.parentClassification && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
                      {it.parentClassification}
                    </span>
                  )}
                  {it.code && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">{it.code}</span>}
                  {it.isGlobal && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">global</span>}
                  {it.isOverridden && (
                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] uppercase text-indigo-500" title="Renamed or unpublished for your company only">
                      customised
                    </span>
                  )}
                  {it.active === false && (
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] uppercase text-amber-600" title="Hidden from selection lists; existing records are unaffected">
                      unpublished
                    </span>
                  )}
                </div>
                {it.description && <p className="truncate text-xs text-slate-500">{it.description}</p>}
              </div>
              <div className="flex flex-shrink-0 items-center gap-1">
                {/* Unpublish, not delete: the element stays in the database and stays attached to
                    every measurement already classified with it — it just stops being offered. */}
                {'active' in it && editableFields(it) && (
                  <button
                    type="button"
                    onClick={() => togglePublished(it)}
                    disabled={busyId === it.id}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
                    title={it.active === false ? 'Publish — offer this again for new records' : 'Unpublish — hide from selection lists (existing records keep it)'}
                  >
                    {busyId === it.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : it.active === false ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                )}
                {editableFields(it) && (
                  <button type="button" onClick={() => startEdit(it)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" title={it.isGlobal ? 'Rename for your company' : 'Edit'}>
                    <Pencil className="h-4 w-4" />
                  </button>
                )}
                {!it.isGlobal && (
                  <button type="button" onClick={() => remove(it)} disabled={busyId === it.id} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50" title="Delete">
                    {busyId === it.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

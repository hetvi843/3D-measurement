// ASC 3D Takeoff — Asset detail page (/assets/:id).
//
// Reads one asset (GET /assets/:id) and shows the full record grouped the same way as the
// form, plus its building association (linked) and an Asset Lifecycle Events panel. Elevated
// roles get Edit (COMPANY_ADMIN | INSPECTOR) and Delete (COMPANY_ADMIN) actions, and may
// record lifecycle events — matching the backend's requireRole gates. Recording an event
// (Installed / Inspected / Repaired / Replaced / Retired) denormalizes onto the asset
// (status / condition), so the asset is reloaded afterwards to reflect its latest state.

import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Pencil,
  Trash2,
  Boxes,
  Building2,
  Plus,
  History,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import EmptyState from '../components/ui/EmptyState';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { Field, TextInput, SelectInput } from '../components/ui/Field';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { assetsApi, buildingsApi } from '../services/resources';
import {
  LIFECYCLE_EVENT_TYPES,
  humanizeEnum,
  emptyEventForm,
  eventToPayload,
  validateEventForm,
  mapServerErrors,
} from '../utils/assetForm';

function formatDate(value, withTime = false) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return withTime ? d.toLocaleString() : d.toLocaleDateString();
}

function formatMoney(value) {
  if (value == null) return '—';
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function DetailRow({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2.5 last:border-0">
      <span className="text-sm text-slate-500">{label}</span>
      <span className="text-right text-sm font-medium text-slate-900">{children ?? '—'}</span>
    </div>
  );
}

function Card({ title, children }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

export default function AssetDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  const state = useApiResource(() => assetsApi.get(id), [id]);
  const asset = state.data;

  const canEdit = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);
  const canRecord = canEdit;

  // Building link (legacy/optional). Assets are project-based now, and the API already
  // returns the project inline, so no extra fetch is needed for the project association.
  const buildingState = useApiResource(
    () => (asset?.buildingId ? buildingsApi.get(asset.buildingId) : Promise.resolve(null)),
    [asset?.buildingId]
  );
  const building = buildingState.data;

  // Lifecycle events for this asset.
  const eventsState = useApiResource(() => assetsApi.listEvents(id), [id]);
  const events = eventsState.data ?? [];

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await assetsApi.remove(id);
      toast.success('Asset deleted');
      navigate('/assets');
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the asset');
      setDeleting(false);
      setConfirmOpen(false);
    }
  };

  // -- Record lifecycle event ------------------------------------------------
  const [eventForm, setEventForm] = useState(emptyEventForm());
  const [eventOpen, setEventOpen] = useState(false);
  const [eventErrors, setEventErrors] = useState({});
  const [eventFormError, setEventFormError] = useState(null);
  const [recording, setRecording] = useState(false);

  const setEventField = (name) => (e) => {
    const { value } = e.target;
    setEventForm((f) => ({ ...f, [name]: value }));
    setEventErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const resetEventForm = () => {
    setEventForm(emptyEventForm());
    setEventErrors({});
    setEventFormError(null);
  };

  const handleRecord = async (e) => {
    e.preventDefault();
    if (recording) return;

    const clientErrors = validateEventForm(eventForm);
    if (Object.keys(clientErrors).length) {
      setEventErrors(clientErrors);
      return;
    }

    setRecording(true);
    setEventFormError(null);
    try {
      await assetsApi.recordEvent(id, eventToPayload(eventForm));
      toast.success('Lifecycle event recorded');
      resetEventForm();
      setEventOpen(false);
      eventsState.reload();
      state.reload(); // status/condition are denormalized onto the asset
    } catch (err) {
      const { fieldErrors, formError } = mapServerErrors(
        err,
        Object.keys(emptyEventForm())
      );
      setEventErrors(fieldErrors);
      setEventFormError(formError || 'Could not record the event');
      toast.error(formError || 'Could not record the event');
    } finally {
      setRecording(false);
    }
  };

  return (
    <div>
      <Link
        to="/assets"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to assets
      </Link>

      {state.loading ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading asset…" />
        </div>
      ) : state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} title="Unable to load asset" />
      ) : (
        <>
          <PageHeader
            title={asset.name}
            description={asset.category?.name ? `Category: ${asset.category.name}` : undefined}
            actions={
              <div className="flex items-center gap-2">
                {canEdit && (
                  <Link
                    to={`/assets/${id}/edit`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Pencil className="h-4 w-4" />
                    Edit
                  </Link>
                )}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3.5 py-2 text-sm font-medium text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete
                  </button>
                )}
              </div>
            }
          />

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card title="Classification">
              <DetailRow label="Name">{asset.name}</DetailRow>
              <DetailRow label="Project">
                {asset.project ? (
                  <Link
                    to={`/projects/${asset.project.id}`}
                    className="inline-flex items-center gap-1.5 text-primary hover:underline"
                  >
                    {asset.project.name}
                  </Link>
                ) : (
                  '—'
                )}
              </DetailRow>
              <DetailRow label="Category">{asset.category?.name || '—'}</DetailRow>
              <DetailRow label="Type">{asset.assetType?.name || '—'}</DetailRow>
              <DetailRow label="Condition">{asset.condition?.name || '—'}</DetailRow>
              {asset.buildingId && (
                <DetailRow label="Building">
                  <Link
                    to={`/buildings/${asset.buildingId}`}
                    className="inline-flex items-center gap-1.5 text-primary hover:underline"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    {building?.name || (buildingState.loading ? 'Loading…' : 'View building')}
                  </Link>
                </DetailRow>
              )}
              <DetailRow label="Status">
                <StatusBadge value={asset.status} />
              </DetailRow>
              <DetailRow label="Priority">
                <StatusBadge value={asset.priority} />
              </DetailRow>
            </Card>

            <Card title="Identification">
              <DetailRow label="Manufacturer">{asset.manufacturerName || '—'}</DetailRow>
              <DetailRow label="Model">{asset.modelNumber || '—'}</DetailRow>
              <DetailRow label="Serial number">{asset.serialNumber || '—'}</DetailRow>
              <DetailRow label="Location">{asset.location || '—'}</DetailRow>
            </Card>

            <Card title="Lifecycle & Condition">
              <DetailRow label="Installation date">{formatDate(asset.installDate)}</DetailRow>
              <DetailRow label="Warranty expiry">{formatDate(asset.warrantyExpiry)}</DetailRow>
              <DetailRow label="Expected life">
                {asset.expectedLifeYears != null ? `${asset.expectedLifeYears} yrs` : '—'}
              </DetailRow>
              <DetailRow label="Remaining useful life">
                {asset.remainingUsefulLifeYears != null
                  ? `${asset.remainingUsefulLifeYears} yrs`
                  : '—'}
              </DetailRow>
              <DetailRow label="Condition rating">
                {asset.conditionRating != null ? `${asset.conditionRating}/5` : '—'}
              </DetailRow>
              <DetailRow label="Last inspected">{formatDate(asset.lastInspectedAt)}</DetailRow>
            </Card>

            <Card title="Financial & Record">
              <DetailRow label="Replacement cost">{formatMoney(asset.replacementCost)}</DetailRow>
              <DetailRow label="Created">{formatDate(asset.createdAt, true)}</DetailRow>
              <DetailRow label="Last updated">{formatDate(asset.updatedAt, true)}</DetailRow>
            </Card>

            {asset.notes && (
              <div className="lg:col-span-2">
                <Card title="Notes">
                  <p className="whitespace-pre-wrap text-sm text-slate-700">{asset.notes}</p>
                </Card>
              </div>
            )}
          </div>

          {/* Asset Lifecycle Events */}
          <section className="mt-6 rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-slate-400" />
                <h2 className="text-sm font-semibold text-slate-900">Lifecycle Events</h2>
              </div>
              {canRecord && !eventOpen && (
                <button
                  type="button"
                  onClick={() => setEventOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  <Plus className="h-4 w-4" />
                  Record event
                </button>
              )}
            </div>

            {canRecord && eventOpen && (
              <form
                onSubmit={handleRecord}
                noValidate
                className="border-b border-slate-100 bg-slate-50/60 p-5"
              >
                {eventFormError && (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                    <span>{eventFormError}</span>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Event type" htmlFor="type" required error={eventErrors.type}>
                    <SelectInput
                      id="type"
                      value={eventForm.type}
                      onChange={setEventField('type')}
                      error={eventErrors.type}
                    >
                      {LIFECYCLE_EVENT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {humanizeEnum(t)}
                        </option>
                      ))}
                    </SelectInput>
                  </Field>
                  <Field
                    label="Event date"
                    htmlFor="eventDate"
                    required
                    error={eventErrors.eventDate}
                  >
                    <TextInput
                      id="eventDate"
                      type="date"
                      value={eventForm.eventDate}
                      onChange={setEventField('eventDate')}
                      error={eventErrors.eventDate}
                    />
                  </Field>
                  <Field
                    label="Condition rating"
                    htmlFor="eventCondition"
                    error={eventErrors.conditionRating}
                    hint="1–5"
                  >
                    <SelectInput
                      id="eventCondition"
                      value={eventForm.conditionRating}
                      onChange={setEventField('conditionRating')}
                      error={eventErrors.conditionRating}
                    >
                      <option value="">—</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </SelectInput>
                  </Field>
                  <Field label="Cost" htmlFor="eventCost" error={eventErrors.cost}>
                    <TextInput
                      id="eventCost"
                      type="number"
                      step="0.01"
                      min="0"
                      value={eventForm.cost}
                      onChange={setEventField('cost')}
                      error={eventErrors.cost}
                      placeholder="0.00"
                    />
                  </Field>
                  <div className="sm:col-span-2 lg:col-span-4">
                    <Field label="Notes" htmlFor="eventNotes" error={eventErrors.notes}>
                      <TextInput
                        id="eventNotes"
                        value={eventForm.notes}
                        onChange={setEventField('notes')}
                        error={eventErrors.notes}
                        maxLength={5000}
                        placeholder="What happened during this event?"
                      />
                    </Field>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      resetEventForm();
                      setEventOpen(false);
                    }}
                    className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={recording}
                    className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {recording && <Loader2 className="h-4 w-4 animate-spin" />}
                    {recording ? 'Recording…' : 'Record event'}
                  </button>
                </div>
              </form>
            )}

            <div className="p-2">
              {eventsState.loading ? (
                <LoadingState label="Loading events…" />
              ) : eventsState.error ? (
                <ErrorState error={eventsState.error} onRetry={eventsState.reload} />
              ) : events.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="No lifecycle events yet"
                  message="Installed, inspected, repaired, replaced and retired events will appear here."
                />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {events.map((ev) => (
                    <li key={ev.id} className="flex items-start justify-between gap-4 px-3 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <StatusBadge value={ev.type} />
                          <span className="text-sm font-medium text-slate-900">
                            {formatDate(ev.eventDate)}
                          </span>
                        </div>
                        {ev.notes && (
                          <p className="mt-1 text-sm text-slate-600">{ev.notes}</p>
                        )}
                      </div>
                      <div className="flex-shrink-0 text-right text-xs text-slate-500">
                        {ev.conditionRating != null && <div>Condition {ev.conditionRating}/5</div>}
                        {ev.cost != null && <div>Cost {formatMoney(ev.cost)}</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Delete asset?"
        message={
          asset
            ? `“${asset.name}” will be removed from your portfolio. This can’t be undone from the app.`
            : ''
        }
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

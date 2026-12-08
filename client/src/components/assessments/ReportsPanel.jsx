// ASC 3D Takeoff — Assessment Reports panel (sub-resource of one assessment).
//
// Lists the assessment's reports (newest first), lets elevated roles create a report and
// drive its Draft → Final → Archived lifecycle inline. Mirrors the AssetDetails lifecycle
// pattern: an inline create form plus a per-row status control, both reloading on success.

import React, { useState } from 'react';
import { FileText, Plus, Loader2, AlertCircle } from 'lucide-react';
import LoadingState from '../ui/LoadingState';
import ErrorState from '../ui/ErrorState';
import EmptyState from '../ui/EmptyState';
import StatusBadge from '../ui/StatusBadge';
import { Field, TextInput, SelectInput } from '../ui/Field';
import { useApiResource } from '../../hooks/useApiResource';
import { useToast } from '../../context/ToastContext';
import { assessmentsApi } from '../../services/resources';
import {
  REPORT_TYPES,
  REPORT_STATUSES,
  humanizeEnum,
  emptyReportForm,
  reportToPayload,
  validateReportForm,
  mapServerErrors,
} from '../../utils/assessmentForm';

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

export default function ReportsPanel({ assessmentId, canEdit }) {
  const toast = useToast();
  const state = useApiResource(() => assessmentsApi.listReports(assessmentId), [assessmentId]);
  const reports = state.data ?? [];

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyReportForm());
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [statusBusyId, setStatusBusyId] = useState(null);

  const setField = (name) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const resetForm = () => {
    setForm(emptyReportForm());
    setErrors({});
    setFormError(null);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (saving) return;
    const clientErrors = validateReportForm(form);
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await assessmentsApi.createReport(assessmentId, reportToPayload(form));
      toast.success('Report created');
      resetForm();
      setOpen(false);
      state.reload();
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(err, Object.keys(emptyReportForm()));
      setErrors(fieldErrors);
      setFormError(fe || 'Could not create the report');
      toast.error(fe || 'Could not create the report');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (report, status) => {
    if (status === report.status) return;
    setStatusBusyId(report.id);
    try {
      await assessmentsApi.updateReport(assessmentId, report.id, { status });
      toast.success(`Report marked ${humanizeEnum(status)}`);
      state.reload();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not update the report');
    } finally {
      setStatusBusyId(null);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-slate-400" />
          <h2 className="text-sm font-semibold text-slate-900">Reports</h2>
        </div>
        {canEdit && !open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            New report
          </button>
        )}
      </div>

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
            <div className="lg:col-span-2">
              <Field label="Title" htmlFor="reportTitle" required error={errors.title}>
                <TextInput
                  id="reportTitle"
                  value={form.title}
                  onChange={setField('title')}
                  error={errors.title}
                  maxLength={255}
                  placeholder="e.g. 2026 Condition Report"
                />
              </Field>
            </div>
            <Field label="Type" htmlFor="reportType">
              <SelectInput id="reportType" value={form.reportType} onChange={setField('reportType')}>
                {REPORT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {humanizeEnum(t)}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Status" htmlFor="reportStatus">
              <SelectInput id="reportStatus" value={form.status} onChange={setField('status')}>
                {REPORT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {humanizeEnum(s)}
                  </option>
                ))}
              </SelectInput>
            </Field>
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
              {saving ? 'Creating…' : 'Create report'}
            </button>
          </div>
        </form>
      )}

      <div className="p-2">
        {state.loading ? (
          <LoadingState label="Loading reports…" />
        ) : state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : reports.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No reports yet"
            message="Condition, reserve-fund and asset reports for this assessment will appear here."
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {reports.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-4 px-3 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-900">{r.title}</span>
                    <StatusBadge value={r.status} />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {humanizeEnum(r.reportType)} · Created {formatDate(r.createdAt)}
                    {r.generatedAt ? ` · Finalized ${formatDate(r.generatedAt)}` : ''}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex flex-shrink-0 items-center gap-2">
                    {statusBusyId === r.id && (
                      <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                    )}
                    <SelectInput
                      aria-label={`Update status for ${r.title}`}
                      value={r.status}
                      disabled={statusBusyId === r.id}
                      onChange={(e) => handleStatusChange(r, e.target.value)}
                      className="w-auto py-1.5 text-xs"
                    >
                      {REPORT_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {humanizeEnum(s)}
                        </option>
                      ))}
                    </SelectInput>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

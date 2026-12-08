// ASC 3D Takeoff — Assessment detail page (/assessments/:id).
//
// Reads one assessment (GET /assessments/:id) and shows the full record grouped the same way
// as the form, plus its building association (linked), inspector (read-only), a condition
// summary, and the Reports + Measurements sub-resource panels. A "Compare history" link opens
// the long-term comparison for the assessment's building. Elevated roles get Edit
// (COMPANY_ADMIN | INSPECTOR) and Delete (COMPANY_ADMIN) — matching the backend requireRole
// gates. Delete goes through a confirmation dialog, then toasts and returns to the list.

import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Trash2, Building2, GitCompare } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import ReportsPanel from '../components/assessments/ReportsPanel';
import MeasurementsPanel from '../components/assessments/MeasurementsPanel';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole, fullName } from '../utils/user';
import { assessmentsApi } from '../services/resources';
import { humanizeEnum } from '../utils/assessmentForm';

function formatDate(value, withTime = false) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return withTime ? d.toLocaleString() : d.toLocaleDateString();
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

function Prose({ label, value }) {
  if (!value) return null;
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</h3>
      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{value}</p>
    </div>
  );
}

export default function AssessmentDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  const state = useApiResource(() => assessmentsApi.get(id), [id]);
  const assessment = state.data;

  const canEdit = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await assessmentsApi.remove(id);
      toast.success('Assessment deleted');
      navigate('/assessments');
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the assessment');
      setDeleting(false);
      setConfirmOpen(false);
    }
  };

  const hasSummary =
    assessment &&
    (assessment.summary || assessment.findings || assessment.recommendations);

  return (
    <div>
      <Link
        to="/assessments"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to assessments
      </Link>

      {state.loading ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading assessment…" />
        </div>
      ) : state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} title="Unable to load assessment" />
      ) : (
        <>
          <PageHeader
            title={assessment.title || `Assessment ${assessment.assessmentYear ?? ''}`}
            description={
              assessment.assessmentType
                ? humanizeEnum(assessment.assessmentType)
                : undefined
            }
            actions={
              <div className="flex items-center gap-2">
                {assessment.buildingId && (
                  <Link
                    to={`/assessments/comparison?buildingId=${assessment.buildingId}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <GitCompare className="h-4 w-4" />
                    Compare history
                  </Link>
                )}
                {canEdit && (
                  <Link
                    to={`/assessments/${id}/edit`}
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
            <Card title="Overview">
              <DetailRow label="Title">{assessment.title || '—'}</DetailRow>
              <DetailRow label="Building">
                {assessment.buildingId ? (
                  <Link
                    to={`/buildings/${assessment.buildingId}`}
                    className="inline-flex items-center gap-1.5 text-primary hover:underline"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    {assessment.building?.name || 'View building'}
                  </Link>
                ) : (
                  '—'
                )}
              </DetailRow>
              <DetailRow label="Year">{assessment.assessmentYear ?? '—'}</DetailRow>
              <DetailRow label="Type">
                {assessment.assessmentType ? humanizeEnum(assessment.assessmentType) : '—'}
              </DetailRow>
              <DetailRow label="Status">
                <StatusBadge value={assessment.status} />
              </DetailRow>
              <DetailRow label="Overall condition">
                {assessment.overallCondition != null ? `${assessment.overallCondition}/5` : '—'}
              </DetailRow>
            </Card>

            <Card title="Schedule & People">
              <DetailRow label="Assessment date">{formatDate(assessment.assessmentDate)}</DetailRow>
              <DetailRow label="Completed date">{formatDate(assessment.completedDate)}</DetailRow>
              <DetailRow label="Inspector">
                {assessment.inspector ? fullName(assessment.inspector) : '—'}
              </DetailRow>
              <DetailRow label="Created by">
                {assessment.createdBy ? fullName(assessment.createdBy) : '—'}
              </DetailRow>
              <DetailRow label="Created">{formatDate(assessment.createdAt, true)}</DetailRow>
              <DetailRow label="Last updated">{formatDate(assessment.updatedAt, true)}</DetailRow>
            </Card>

            {hasSummary && (
              <div className="lg:col-span-2">
                <Card title="Summary, Findings & Recommendations">
                  <div className="space-y-4">
                    <Prose label="Summary" value={assessment.summary} />
                    <Prose label="Findings" value={assessment.findings} />
                    <Prose label="Recommendations" value={assessment.recommendations} />
                  </div>
                </Card>
              </div>
            )}
          </div>

          {/* Sub-resources */}
          <div className="mt-6 space-y-6">
            <ReportsPanel assessmentId={id} canEdit={canEdit} />
            <MeasurementsPanel assessmentId={id} canEdit={canEdit} />
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Delete assessment?"
        message={
          assessment
            ? `“${assessment.title || `Assessment ${assessment.assessmentYear ?? ''}`}” will be removed from your portfolio. This can’t be undone from the app.`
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

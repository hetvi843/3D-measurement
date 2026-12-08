// ASC 3D Takeoff — Building detail page (/buildings/:id).
//
// Reads one building (GET /buildings/:id) and shows the full record grouped the same way
// as the form. Elevated roles get Edit (COMPANY_ADMIN | INSPECTOR) and Delete
// (COMPANY_ADMIN) actions — matching the backend's requireRole gates. Delete goes through
// a confirmation dialog, then toasts and returns to the list.

import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Trash2, Building2 } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { buildingsApi } from '../services/resources';

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

function DetailRow({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2.5 last:border-0">
      <span className="text-sm text-slate-500">{label}</span>
      <span className="text-right text-sm font-medium text-slate-900">
        {children ?? '—'}
      </span>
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

export default function BuildingDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  const state = useApiResource(() => buildingsApi.get(id), [id]);
  const building = state.data;

  const canEdit = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await buildingsApi.remove(id);
      toast.success('Building deleted');
      navigate('/buildings');
    } catch (err) {
      toast.error(
        err?.response?.data?.error?.message || 'Could not delete the building'
      );
      setDeleting(false);
      setConfirmOpen(false);
    }
  };

  return (
    <div>
      <Link
        to="/buildings"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to buildings
      </Link>

      {state.loading ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading building…" />
        </div>
      ) : state.error ? (
        <ErrorState
          error={state.error}
          onRetry={state.reload}
          title="Unable to load building"
        />
      ) : (
        <>
          <PageHeader
            title={building.name}
            description={building.code ? `Code: ${building.code}` : undefined}
            actions={
              <div className="flex items-center gap-2">
                {canEdit && (
                  <Link
                    to={`/buildings/${id}/edit`}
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
            <Card title="Building Information">
              <DetailRow label="Name">{building.name}</DetailRow>
              <DetailRow label="Code">{building.code || '—'}</DetailRow>
              <DetailRow label="Status">
                <StatusBadge value={building.status} />
              </DetailRow>
            </Card>

            <Card title="Address">
              <DetailRow label="Address line 1">{building.addressLine1 || '—'}</DetailRow>
              <DetailRow label="Address line 2">{building.addressLine2 || '—'}</DetailRow>
              <DetailRow label="City">{building.city || '—'}</DetailRow>
              <DetailRow label="Region">{building.region || '—'}</DetailRow>
              <DetailRow label="Postal code">{building.postalCode || '—'}</DetailRow>
              <DetailRow label="Country">{building.country || '—'}</DetailRow>
            </Card>

            <Card title="Construction">
              <DetailRow label="Year built">{building.yearBuilt ?? '—'}</DetailRow>
              <DetailRow label="Storeys">{building.storeys ?? '—'}</DetailRow>
              <DetailRow label="Gross floor area">
                {building.grossFloorAreaSqm != null
                  ? `${building.grossFloorAreaSqm.toLocaleString()} m²`
                  : '—'}
              </DetailRow>
            </Card>

            <Card title="Record">
              <DetailRow label="Created">{formatDate(building.createdAt)}</DetailRow>
              <DetailRow label="Last updated">{formatDate(building.updatedAt)}</DetailRow>
            </Card>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Delete building?"
        message={
          building
            ? `“${building.name}” will be removed from your portfolio. This can’t be undone from the app.`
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

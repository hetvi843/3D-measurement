// ASC 3D Takeoff — Project detail page (/projects/:id).
//
// The project workspace: a complete, polished view of one project. It shows the project's
// information (name, status, description, created/last-modified dates) alongside live
// takeoff statistics (drawings, pages, rooms, measurement progress) derived from the saved
// takeoff document, and embeds full Drawing Management.
//
// Actions mirror the backend's requireRole gates: Open 3D Takeoff (any tenant user), Edit
// (COMPANY_ADMIN | INSPECTOR), Delete (COMPANY_ADMIN), and Return to Projects.

import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Pencil,
  Trash2,
  Ruler,
  Files,
  Layers,
  LayoutGrid,
  Activity,
} from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import DrawingManager from '../components/projects/DrawingManager';
import ActivityTimeline from '../components/projects/ActivityTimeline';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { projectsApi, takeoffApi } from '../services/resources';

function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

// Derive headline takeoff statistics + a 3-stage progress heuristic from the saved doc:
//   1. drawings uploaded  2. rooms created  3. measurements taken
function computeStats(doc) {
  const drawings = doc?.drawings || [];

  // Project-wide totals (across EVERY drawing) come from the server `totals` — the top-level
  // pages/rooms in the response are scoped to the active drawing only (per-drawing isolation).
  const totals = doc?.totals || {};
  const pageCount = totals.pages ?? (doc?.pages || []).length;
  const roomCount = totals.rooms ?? (doc?.rooms || []).length;
  const roomsMeasured =
    totals.roomsMeasured ??
    (doc?.rooms || []).filter((r) => {
      const m = r.measurements || {};
      return (m.floor?.length || 0) + (m.walls?.length || 0) > 0;
    }).length;

  const stages = [drawings.length > 0, roomCount > 0, roomsMeasured > 0];
  const completed = stages.filter(Boolean).length;
  const progress = completed / stages.length;

  const label =
    drawings.length === 0
      ? 'Not started'
      : roomCount === 0
        ? 'Drawings uploaded'
        : roomsMeasured === 0
          ? 'Spaces added'
          : 'In progress';

  // Most recent activity across the project row, the takeoff scene, and the drawings.
  const times = [
    doc?.scene?.updatedAt,
    ...drawings.map((d) => d.updatedAt || d.createdAt),
  ]
    .filter(Boolean)
    .map((t) => new Date(t).getTime())
    .filter((t) => !Number.isNaN(t));

  return {
    drawings: drawings.length,
    pages: pageCount,
    rooms: roomCount,
    roomsMeasured,
    progress,
    progressLabel: label,
    lastTakeoffActivity: times.length ? new Date(Math.max(...times)) : null,
  };
}

function StatCard({ icon: Icon, label, value, sub }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-slate-500">
        <Icon className="h-4 w-4" />
        <span className="text-xs font-medium uppercase tracking-wide">{label}</span>
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  );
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

export default function ProjectDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  const state = useApiResource(() => projectsApi.get(id), [id]);
  const project = state.data;

  // Takeoff document → statistics (drawings/pages/rooms/progress/last activity).
  const [doc, setDoc] = useState(null);
  const reloadStats = useCallback(() => {
    let cancelled = false;
    takeoffApi
      .get(id)
      .then((d) => {
        if (!cancelled) setDoc(d);
      })
      .catch(() => {
        /* stats are best-effort; the page still renders without them */
      });
    return () => {
      cancelled = true;
    };
  }, [id]);
  useEffect(() => reloadStats(), [reloadStats]);

  const stats = computeStats(doc);

  const canEdit = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await projectsApi.remove(id);
      toast.success('Project archived — it is preserved and can be restored.');
      navigate('/projects');
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the project');
      setDeleting(false);
      setConfirmOpen(false);
    }
  };

  const lastModified =
    stats.lastTakeoffActivity && project
      ? new Date(
          Math.max(stats.lastTakeoffActivity.getTime(), new Date(project.updatedAt).getTime())
        )
      : project?.updatedAt;

  return (
    <div>
      <Link
        to="/projects"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to projects
      </Link>

      {state.loading ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading project…" />
        </div>
      ) : state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} title="Unable to load project" />
      ) : (
        <>
          <PageHeader
            title={
              <span className="flex items-center gap-2.5">
                {project.name}
                <StatusBadge value={project.status} />
              </span>
            }
            description={project.description || undefined}
            actions={
              <div className="flex items-center gap-2">
                <Link
                  to={`/takeoff?projectId=${project.id}`}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
                >
                  <Ruler className="h-4 w-4" />
                  Open 3D Takeoff
                </Link>
                {canEdit && (
                  <Link
                    to={`/projects/${id}/edit`}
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
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-white px-3.5 py-2 text-sm font-medium text-amber-700 hover:bg-amber-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    Archive
                  </button>
                )}
              </div>
            }
          />

          {/* Statistics */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard
              icon={Files}
              label="Drawings"
              value={stats.drawings}
              sub={`${stats.pages} ${stats.pages === 1 ? 'page' : 'pages'} total`}
            />
            <StatCard icon={Layers} label="Pages" value={stats.pages} sub="Across all drawings" />
            <StatCard
              icon={LayoutGrid}
              label="Spaces"
              value={stats.rooms}
              sub={`${stats.roomsMeasured} measured`}
            />
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-slate-500">
                <Activity className="h-4 w-4" />
                <span className="text-xs font-medium uppercase tracking-wide">Takeoff progress</span>
              </div>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">
                {Math.round(stats.progress * 100)}%
              </p>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${Math.round(stats.progress * 100)}%` }}
                />
              </div>
              <p className="mt-1 text-xs text-slate-500">{stats.progressLabel}</p>
            </div>
          </div>

          {/* Information + record */}
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card title="Project Information">
              <DetailRow label="Name">{project.name}</DetailRow>
              <DetailRow label="Status">
                <StatusBadge value={project.status} />
              </DetailRow>
              <DetailRow label="Description">{project.description || '—'}</DetailRow>
            </Card>

            <Card title="Record">
              <DetailRow label="Created">{formatDateTime(project.createdAt)}</DetailRow>
              <DetailRow label="Last modified">{formatDateTime(lastModified)}</DetailRow>
              <DetailRow label="Drawings uploaded">{stats.drawings}</DetailRow>
            </Card>
          </div>

          {/* Drawing management */}
          <div className="mt-6">
            <DrawingManager projectId={id} canManage={canEdit} onChange={reloadStats} />
          </div>

          {/* Recent activity */}
          <div className="mt-6">
            <ActivityTimeline projectId={id} />
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Archive project?"
        message={
          project
            ? `“${project.name}” will be hidden from your workspace. Nothing is deleted — the project and everything under it (drawings, measurements, plans) is preserved and can be restored.`
            : ''
        }
        confirmLabel={deleting ? 'Archiving…' : 'Archive'}
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

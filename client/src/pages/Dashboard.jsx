// ASC 3D Takeoff — Dashboard.
//
// Live overview connected to the deployed backend. Headline metrics come from each
// module's list `pagination.total`; the activity panels show the most recent buildings
// and assessments. All demo/hardcoded figures have been removed — every number here is
// fetched from the API (with loading/error/empty handling).

import React from 'react';
import { Link } from 'react-router-dom';
import {
  FolderKanban,
  Boxes,
  ClipboardList,
  PiggyBank,
  ArrowRight,
} from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import EmptyState from '../components/ui/EmptyState';
import StatusBadge from '../components/ui/StatusBadge';
import { useApiResource } from '../hooks/useApiResource';
import { dashboardApi } from '../services/resources';
import { useAuth } from '../context/AuthContext';
import { fullName } from '../utils/user';

const METRIC_CARDS = [
  { key: 'projects', label: 'Projects', icon: FolderKanban, to: '/projects' },
  { key: 'assets', label: 'Tracked Assets', icon: Boxes, to: '/assets' },
  { key: 'assessments', label: 'Assessments', icon: ClipboardList, to: '/assessments' },
  { key: 'reserveFunds', label: 'Reserve Fund Plans', icon: PiggyBank, to: '/reserve-funds' },
];

function MetricCard({ label, icon: Icon, value, loading, to }) {
  return (
    <Link
      to={to}
      className="group rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-colors hover:border-slate-300"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm text-slate-500">{label}</span>
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-500 group-hover:bg-slate-900 group-hover:text-white">
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
        {loading ? (
          <span className="inline-block h-8 w-16 animate-pulse rounded bg-slate-100" />
        ) : (
          value ?? 0
        )}
      </p>
    </Link>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const summary = useApiResource(() => dashboardApi.summary(), []);
  const recent = useApiResource(() => dashboardApi.recent(), []);

  return (
    <div>
      <PageHeader
        title={`Welcome back, ${user?.firstName || fullName(user) || 'there'}`}
        description="A live overview of your projects."
      />

      {/* Metrics */}
      {summary.error ? (
        <ErrorState error={summary.error} onRetry={summary.reload} />
      ) : (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {METRIC_CARDS.map((card) => (
            <MetricCard
              key={card.key}
              label={card.label}
              icon={card.icon}
              to={card.to}
              loading={summary.loading}
              value={summary.data?.[card.key]}
            />
          ))}
        </div>
      )}

      {/* Activity panels */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <RecentProjects state={recent} />
        <RecentAssessments state={recent} />
      </div>
    </div>
  );
}

function PanelShell({ title, to, children }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        <Link
          to={to}
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          View all
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      <div className="p-2">{children}</div>
    </section>
  );
}

function RecentProjects({ state }) {
  const projects = state.data?.projects ?? [];
  return (
    <PanelShell title="Recent Projects" to="/projects">
      {state.loading ? (
        <LoadingState label="Loading projects…" />
      ) : state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} />
      ) : projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="No projects yet"
          message="Projects you create will appear here."
        />
      ) : (
        <ul className="divide-y divide-slate-100">
          {projects.map((p) => (
            <li key={p.id}>
              <Link
                to={`/projects/${p.id}`}
                className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 hover:bg-slate-50"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">{p.name}</p>
                  <p className="truncate text-xs text-slate-500">
                    {p.description || '—'}
                  </p>
                </div>
                <StatusBadge value={p.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PanelShell>
  );
}

function RecentAssessments({ state }) {
  const assessments = state.data?.assessments ?? [];
  return (
    <PanelShell title="Recent Assessments" to="/assessments">
      {state.loading ? (
        <LoadingState label="Loading assessments…" />
      ) : state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} />
      ) : assessments.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No assessments yet"
          message="Assessments you create will appear here."
        />
      ) : (
        <ul className="divide-y divide-slate-100">
          {assessments.map((a) => (
            <li key={a.id}>
              <Link
                to={`/assessments/${a.id}`}
                className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 hover:bg-slate-50"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {a.title || `Assessment ${a.assessmentYear ?? ''}`}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    {a.building?.name || a.assessmentType || '—'}
                  </p>
                </div>
                <StatusBadge value={a.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PanelShell>
  );
}

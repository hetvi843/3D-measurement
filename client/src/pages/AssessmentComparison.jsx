// ASC 3D Takeoff — Assessment historical comparison (/assessments/comparison).
//
// Long-term comparison across a building's assessment years, backed by
// GET /assessments/comparison?buildingId=. Pick a building (or arrive pre-filtered via
// ?buildingId=…), then see the condition trend and a per-year timeline with measurement
// roll-ups. Read-only — any authenticated tenant user may view it.

import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, GitCompare, Building2 } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import EmptyState from '../components/ui/EmptyState';
import StatusBadge from '../components/ui/StatusBadge';
import DataTable from '../components/ui/DataTable';
import { Field, SelectInput } from '../components/ui/Field';
import { useApiResource } from '../hooks/useApiResource';
import { assessmentsApi, buildingsApi } from '../services/resources';
import { humanizeEnum } from '../utils/assessmentForm';

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

// Condition is 1..5; render a simple proportional bar so the trend reads at a glance.
function ConditionBar({ value }) {
  if (value == null) return <span className="text-slate-400">—</span>;
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${(value / 5) * 100}%` }}
        />
      </div>
      <span className="text-xs font-medium text-slate-700">{value}/5</span>
    </div>
  );
}

export default function AssessmentComparison() {
  const [searchParams, setSearchParams] = useSearchParams();
  const buildingId = searchParams.get('buildingId') || '';

  const buildingsState = useApiResource(() => buildingsApi.list({ pageSize: 100 }), []);
  const buildings = buildingsState.data?.data ?? [];

  const comparison = useApiResource(
    () => (buildingId ? assessmentsApi.comparison({ buildingId }) : Promise.resolve(null)),
    [buildingId]
  );

  const onBuildingChange = (e) => {
    const value = e.target.value;
    setSearchParams(value ? { buildingId: value } : {});
  };

  const data = comparison.data;
  const timeline = data?.timeline ?? [];

  const columns = [
    {
      header: 'Year',
      render: (t) => (
        <Link
          to={`/assessments/${t.assessmentId}`}
          className="font-medium text-slate-900 hover:text-primary hover:underline"
        >
          {t.assessmentYear}
        </Link>
      ),
    },
    { header: 'Title', render: (t) => t.title || '—' },
    { header: 'Type', render: (t) => (t.assessmentType ? humanizeEnum(t.assessmentType) : '—') },
    { header: 'Status', render: (t) => <StatusBadge value={t.status} /> },
    { header: 'Condition', render: (t) => <ConditionBar value={t.overallCondition} /> },
    { header: 'Completed', render: (t) => formatDate(t.completedDate) },
    { header: 'Measurements', align: 'right', render: (t) => t.measurementCount ?? 0 },
  ];

  return (
    <div>
      <Link
        to="/assessments"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to assessments
      </Link>

      <PageHeader
        title="Assessment History Comparison"
        description="Compare condition and measurements across a building's assessment years."
      />

      <div className="mb-6 max-w-md">
        <Field
          label="Building"
          htmlFor="comparisonBuilding"
          hint={buildingsState.error ? 'Could not load buildings' : undefined}
        >
          <SelectInput
            id="comparisonBuilding"
            value={buildingId}
            onChange={onBuildingChange}
            disabled={buildingsState.loading}
          >
            <option value="">
              {buildingsState.loading ? 'Loading…' : 'Select a building'}
            </option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.project ? ` — ${b.project.name}` : ''}
                {b.code ? ` (${b.code})` : ''}
              </option>
            ))}
          </SelectInput>
        </Field>
      </div>

      {!buildingId ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <EmptyState
            icon={GitCompare}
            title="Choose a building"
            message="Select a building above to compare its assessments across years."
          />
        </div>
      ) : comparison.loading ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading comparison…" />
        </div>
      ) : comparison.error ? (
        <ErrorState
          error={comparison.error}
          onRetry={comparison.reload}
          title="Unable to load comparison"
        />
      ) : timeline.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <EmptyState
            icon={GitCompare}
            title="No assessments to compare"
            message="This building has no assessments yet."
          />
        </div>
      ) : (
        <>
          {data.building && (
            <div className="mb-4 flex items-center gap-2 text-sm text-slate-600">
              <Building2 className="h-4 w-4 text-slate-400" />
              <Link to={`/buildings/${data.buildingId}`} className="font-medium hover:underline">
                {data.building.name}
              </Link>
              <span className="text-slate-400">· {data.count} assessment(s)</span>
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <DataTable columns={columns} rows={timeline} keyField="assessmentId" />
          </div>
        </>
      )}
    </div>
  );
}

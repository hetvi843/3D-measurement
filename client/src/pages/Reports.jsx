// ASC 3D Takeoff — Reports.
//
// A portfolio reporting surface built entirely on the existing list APIs (no new backend).
// Four report types — Projects, Assessments, Reserve Funds, Takeoff — each render as a
// print-friendly document with headline stats + a table, and can be exported to CSV or PDF
// or sent to the printer. The Takeoff report is scoped to a chosen project (its rooms /
// measured areas).

import React, { useMemo, useRef, useState } from 'react';
import { FileText, ClipboardList, PiggyBank, Boxes, Download, FileDown, Printer } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import EmptyState from '../components/ui/EmptyState';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { projectsApi, assessmentsApi, reserveFundsApi, takeoffApi } from '../services/resources';
import { downloadCSV, downloadPDF, printNode } from '../utils/reportExport';
import { humanizeEnum } from '../utils/assessmentForm';

const fmtMoney = (v) =>
  v == null
    ? '—'
    : new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 0,
      }).format(Number(v) || 0);
const fmtArea = (v) =>
  v == null ? '—' : `${(Number(v) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} m²`;
const fmtDate = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
};

const REPORTS = {
  projects: {
    label: 'Project Report',
    icon: FileText,
    description: 'Every project in your portfolio with its status.',
    columns: [
      { header: 'Project', value: (r) => r.name },
      { header: 'Status', value: (r) => humanizeEnum(r.status || '') },
      { header: 'Description', value: (r) => r.description || '' },
      { header: 'Created', value: (r) => fmtDate(r.createdAt) },
    ],
    stats: (rows) => [
      { label: 'Projects', value: rows.length },
      { label: 'Active', value: rows.filter((r) => r.status === 'ACTIVE').length },
      { label: 'Archived', value: rows.filter((r) => r.status === 'ARCHIVED').length },
    ],
  },
  assessments: {
    label: 'Assessment Report',
    icon: ClipboardList,
    description: 'Condition assessments across the portfolio.',
    columns: [
      { header: 'Title', value: (r) => r.title || `Assessment ${r.assessmentYear ?? ''}` },
      { header: 'Building', value: (r) => r.building?.name || '' },
      { header: 'Year', value: (r) => r.assessmentYear ?? '' },
      { header: 'Type', value: (r) => (r.assessmentType ? humanizeEnum(r.assessmentType) : '') },
      { header: 'Status', value: (r) => humanizeEnum(r.status || '') },
      { header: 'Condition', value: (r) => (r.overallCondition != null ? `${r.overallCondition}/5` : '') },
    ],
    stats: (rows) => [
      { label: 'Assessments', value: rows.length },
      { label: 'Completed', value: rows.filter((r) => r.status === 'COMPLETED').length },
      { label: 'In progress', value: rows.filter((r) => r.status === 'IN_PROGRESS').length },
    ],
  },
  reserveFunds: {
    label: 'Reserve Fund Report',
    icon: PiggyBank,
    description: 'Capital funding plans and opening balances.',
    columns: [
      { header: 'Plan', value: (r) => r.name },
      { header: 'Building', value: (r) => r.building?.name || '' },
      { header: 'Start Year', value: (r) => r.planStartYear ?? '' },
      { header: 'Horizon (yrs)', value: (r) => r.horizonYears ?? '', num: true },
      { header: 'Opening Balance', value: (r) => fmtMoney(r.openingBalance), num: true },
      { header: 'Items', value: (r) => r.itemCount ?? 0, num: true },
    ],
    stats: (rows) => [
      { label: 'Plans', value: rows.length },
      {
        label: 'Total opening balance',
        value: fmtMoney(rows.reduce((s, r) => s + (Number(r.openingBalance) || 0), 0)),
      },
    ],
  },
  takeoff: {
    label: 'Takeoff Report',
    icon: Boxes,
    description: 'Measured rooms and areas for one project.',
    needsProject: true,
    columns: [
      { header: 'Drawing', value: (r) => r._drawingName || '—' },
      { header: 'Room', value: (r) => r.name },
      { header: 'Floor Area', value: (r) => fmtArea(r.floorArea), num: true },
      { header: 'Wall Area', value: (r) => fmtArea(r.wallArea), num: true },
      { header: 'Total', value: (r) => fmtArea((r.floorArea || 0) + (r.wallArea || 0)), num: true },
    ],
    stats: (rows) => [
      { label: 'Rooms', value: rows.length },
      { label: 'Floor area', value: fmtArea(rows.reduce((s, r) => s + (Number(r.floorArea) || 0), 0)) },
      { label: 'Wall area', value: fmtArea(rows.reduce((s, r) => s + (Number(r.wallArea) || 0), 0)) },
    ],
  },
};

const SELECT =
  'rounded-md border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring';

export default function Reports() {
  const toast = useToast();
  const [type, setType] = useState('projects');
  const [projectId, setProjectId] = useState('');
  const [exporting, setExporting] = useState(false);
  const reportRef = useRef(null);

  const config = REPORTS[type];

  // Only load the project picker for report types that need it (avoids a duplicate fetch).
  const projectsState = useApiResource(
    () => (config.needsProject ? projectsApi.list({ pageSize: 100 }) : Promise.resolve({ data: [] })),
    [config.needsProject]
  );
  const projects = projectsState.data?.data ?? [];

  const dataState = useApiResource(async () => {
    if (type === 'projects') return (await projectsApi.list({ pageSize: 100 })).data ?? [];
    if (type === 'assessments') return (await assessmentsApi.list({ pageSize: 100 })).data ?? [];
    if (type === 'reserveFunds') return (await reserveFundsApi.list({ pageSize: 100 })).data ?? [];
    if (type === 'takeoff') {
      if (!projectId) return [];
      // Rooms are isolated per drawing, so aggregate every drawing's rooms for a whole-project
      // report (one GET per drawing; tag each room with its drawing name).
      const doc = await takeoffApi.get(projectId);
      const drawings = doc.drawings ?? [];
      if (drawings.length <= 1) {
        const name = drawings[0]?.name;
        return (doc.rooms ?? []).map((r) => ({ ...r, _drawingName: name }));
      }
      const perDrawing = await Promise.all(drawings.map((d) => takeoffApi.get(projectId, d.id)));
      return perDrawing.flatMap((d, i) =>
        (d.rooms ?? []).map((r) => ({ ...r, _drawingName: drawings[i].name }))
      );
    }
    return [];
  }, [type, projectId]);

  const rows = dataState.data ?? [];
  const stats = useMemo(() => config.stats(rows), [config, rows]);
  const generatedAt = useMemo(
    () => new Date().toLocaleString(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [type, projectId, rows.length]
  );
  const reportTitle =
    type === 'takeoff' && projectId
      ? `${config.label} — ${projects.find((p) => p.id === projectId)?.name || ''}`.trim()
      : config.label;

  const fileBase = reportTitle.replace(/[^a-z0-9]+/gi, '-').toLowerCase();

  const handleCSV = () => {
    if (!rows.length) return;
    downloadCSV(`${fileBase}.csv`, config.columns, rows);
  };

  const handlePDF = async () => {
    if (!reportRef.current) return;
    setExporting(true);
    try {
      await downloadPDF(reportRef.current, `${fileBase}.pdf`);
    } catch {
      toast.error('Could not generate the PDF');
    } finally {
      setExporting(false);
    }
  };

  const handlePrint = () => {
    if (reportRef.current) printNode(reportRef.current, reportTitle);
  };

  const needsProject = config.needsProject && !projectId;

  return (
    <div>
      <PageHeader title="Reports" description="Generate and export portfolio reports." />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Object.entries(REPORTS).map(([key, r]) => {
          const Icon = r.icon;
          const active = key === type;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setType(key)}
              className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-colors ${
                active
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div
                className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg ${
                  active ? 'bg-primary text-primary-foreground' : 'bg-slate-100 text-slate-500'
                }`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900">{r.label}</p>
                <p className="mt-0.5 text-xs text-slate-500">{r.description}</p>
              </div>
            </button>
          );
        })}
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {config.needsProject && (
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className={SELECT}
              aria-label="Select project"
            >
              <option value="">Select a project…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCSV}
            disabled={!rows.length}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            CSV
          </button>
          <button
            type="button"
            onClick={handlePDF}
            disabled={!rows.length || exporting}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileDown className="h-4 w-4" />
            {exporting ? 'Exporting…' : 'PDF'}
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={!rows.length}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
          >
            <Printer className="h-4 w-4" />
            Print
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        {needsProject ? (
          <EmptyState
            icon={Boxes}
            title="Select a project"
            message="Choose a project above to generate its takeoff report."
          />
        ) : dataState.loading ? (
          <LoadingState label="Building report…" />
        ) : dataState.error ? (
          <ErrorState error={dataState.error} onRetry={dataState.reload} />
        ) : rows.length === 0 ? (
          <EmptyState title="Nothing to report" message="There is no data for this report yet." />
        ) : (
          <div ref={reportRef} className="p-6">
            <h1 className="text-lg font-semibold text-slate-900">{reportTitle}</h1>
            <p className="muted mt-0.5 text-xs text-slate-500">Generated {generatedAt}</p>

            <div className="cards mt-4 flex flex-wrap gap-3">
              {stats.map((s) => (
                <div key={s.label} className="card rounded-lg border border-slate-200 px-4 py-2.5">
                  <div className="l text-[11px] text-slate-500">{s.label}</div>
                  <div className="v mt-0.5 text-base font-semibold text-slate-900">{s.value}</div>
                </div>
              ))}
            </div>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr>
                    {config.columns.map((c) => (
                      <th
                        key={c.header}
                        className={`border border-slate-200 bg-slate-50 px-3 py-2 text-[10px] font-medium uppercase tracking-wide text-slate-500 ${
                          c.num ? 'num text-right' : 'text-left'
                        }`}
                      >
                        {c.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.id || i}>
                      {config.columns.map((c) => (
                        <td
                          key={c.header}
                          className={`border border-slate-200 px-3 py-2 text-slate-700 ${
                            c.num ? 'num text-right' : 'text-left'
                          }`}
                        >
                          {String(c.value(r) ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

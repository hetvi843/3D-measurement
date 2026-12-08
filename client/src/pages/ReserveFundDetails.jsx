// ASC 3D Takeoff — Reserve Fund plan detail (/reserve-funds/:id).
//
// The working surface for a reserve fund study: plan parameters, the year-by-year funding
// forecast (opening balance → contribution + interest − expenditure → closing/remaining
// balance), a summary (remaining/ending balance, totals, recommended level contribution),
// and a line-item editor (per-year expense + contribution — budget & forecast editing).
// Items can also be generated from the building's assets (replacement forecasting). Elevated
// roles get Edit/Delete; every mutation re-runs the forecast so the numbers stay in sync.

import React, { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Trash2, Plus, Building2, Wand2, RefreshCw, Upload, Sparkles } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import EmptyState from '../components/ui/EmptyState';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { Field, TextInput } from '../components/ui/Field';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { reserveFundsApi } from '../services/resources';
import { fileToDataUrl } from '../services/knowledgeService';
import {
  formatMoney,
  formatPercent,
  emptyItemForm,
  itemToForm,
  itemToPayload,
  validateItemForm,
  mapServerErrors,
} from '../utils/reserveFundForm';

const money2 = (v) => formatMoney(v, { maximumFractionDigits: 0 });

function StatCard({ label, value, tone = 'default' }) {
  const toneCls =
    tone === 'good'
      ? 'text-emerald-700'
      : tone === 'bad'
      ? 'text-red-600'
      : 'text-slate-900';
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${toneCls}`}>{value}</p>
    </div>
  );
}

export default function ReserveFundDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  const canEdit = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);
  const canDelete = hasRole(user, ['COMPANY_ADMIN']);

  const [refreshKey, setRefreshKey] = useState(0);
  const [funding, setFunding] = useState('as_entered');
  const refresh = () => setRefreshKey((k) => k + 1);

  const planState = useApiResource(() => reserveFundsApi.get(id), [id, refreshKey]);
  const forecastState = useApiResource(
    () => reserveFundsApi.forecast(id, { funding }),
    [id, refreshKey, funding]
  );

  const plan = planState.data;
  const forecast = forecastState.data;
  const items = plan?.items ?? [];

  const [editorItem, setEditorItem] = useState(null); // { mode:'new'|'edit', item? }
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [planDelete, setPlanDelete] = useState(false);
  const [importing, setImporting] = useState(false);
  const importInput = useRef(null);

  const handleImport = async (file) => {
    if (!file) return;
    setImporting(true);
    try {
      const content = await fileToDataUrl(file);
      await reserveFundsApi.importSpreadsheet(id, { content, filename: file.name });
      toast.success('Spreadsheet imported and analysed');
      refresh();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not import the spreadsheet');
    } finally {
      setImporting(false);
    }
  };

  const handleReanalyze = async () => {
    try {
      await reserveFundsApi.analyzeImport(id);
      toast.success('Imported data re-analysed');
      refresh();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not analyse the imported data');
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const res = await reserveFundsApi.generate(id, { mode: 'replace' });
      toast.success(`Generated ${res.itemsCreated ?? 0} item(s) from assets`);
      refresh();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not generate items');
    } finally {
      setGenerating(false);
    }
  };

  const handleDeleteItem = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await reserveFundsApi.removeItem(id, toDelete.id);
      toast.success('Item removed');
      setToDelete(null);
      refresh();
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not remove the item');
    } finally {
      setDeleting(false);
    }
  };

  const handleDeletePlan = async () => {
    setDeleting(true);
    try {
      await reserveFundsApi.remove(id);
      toast.success('Plan archived — it is preserved and can be restored.');
      navigate('/reserve-funds');
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not delete the plan');
      setDeleting(false);
    }
  };

  if (planState.loading && !plan) {
    return (
      <div>
        <PageHeader title="Reserve Fund Plan" />
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading plan…" />
        </div>
      </div>
    );
  }
  if (planState.error) {
    return (
      <div>
        <PageHeader title="Reserve Fund Plan" />
        <ErrorState error={planState.error} onRetry={planState.reload} />
      </div>
    );
  }
  if (!plan) return null;

  const summary = forecast?.summary;

  return (
    <div>
      <Link
        to="/reserve-funds"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to reserve funds
      </Link>

      <PageHeader
        title={plan.name}
        description={
          plan.buildingId ? (
            <span className="inline-flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5" />
              <Link to={`/buildings/${plan.buildingId}`} className="hover:text-primary hover:underline">
                {plan.building?.name || 'Building'}
              </Link>
            </span>
          ) : (
            'Long-term capital funding plan'
          )
        }
        actions={
          <div className="flex items-center gap-2">
            {canEdit && (
              <>
                <input
                  ref={importInput}
                  type="file"
                  accept=".xlsx,.xlsm,.csv,.tsv"
                  className="hidden"
                  onChange={(e) => {
                    handleImport(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => importInput.current?.click()}
                  disabled={importing}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  title="Import an existing Reserve Fund / Capital Asset spreadsheet"
                >
                  {importing ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  Import spreadsheet
                </button>
              </>
            )}
            {canEdit && (
              <Link
                to={`/reserve-funds/${id}/edit`}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Pencil className="h-4 w-4" />
                Edit
              </Link>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => setPlanDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-amber-700 hover:bg-amber-50"
              >
                <Trash2 className="h-4 w-4" />
                Archive
              </button>
            )}
          </div>
        }
      />

      {/* Parameters */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Start year" value={plan.planStartYear} />
        <StatCard label="Horizon" value={`${plan.horizonYears} yrs`} />
        <StatCard label="Opening balance" value={money2(plan.openingBalance)} />
        <StatCard label="Inflation" value={formatPercent(plan.inflationRate)} />
        <StatCard label="Interest" value={formatPercent(plan.interestRate)} />
      </div>

      {/* Imported spreadsheet — dynamic view generated from whatever structure was uploaded */}
      {plan.importedData && (
        <ImportedPlanSection
          imported={plan.importedData}
          analysis={plan.aiAnalysis}
          canEdit={canEdit}
          onReanalyze={handleReanalyze}
        />
      )}

      {/* Forecast summary */}
      {summary && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard
            label="Ending balance"
            value={money2(summary.endingBalance)}
            tone={summary.endingBalance < 0 ? 'bad' : 'good'}
          />
          <StatCard
            label="Minimum balance"
            value={money2(summary.minimumBalance)}
            tone={summary.minimumBalance < 0 ? 'bad' : 'default'}
          />
          <StatCard label="Total expenditure" value={money2(summary.totalExpenditure)} />
          <StatCard label="Total contributions" value={money2(summary.totalContributions)} />
          <StatCard
            label="Recommended / yr"
            value={money2(forecast.recommendedAnnualContribution)}
          />
        </div>
      )}

      {/* Forecast table */}
      <section className="mb-8 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Funding forecast</h2>
            <p className="text-xs text-slate-500">
              {summary?.fullyFunded
                ? 'Fully funded across the horizon.'
                : 'Balance goes negative — underfunded.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500" htmlFor="funding">
              Contributions
            </label>
            <select
              id="funding"
              value={funding}
              onChange={(e) => setFunding(e.target.value)}
              className="rounded-md border border-slate-200 bg-white py-1.5 pl-2.5 pr-8 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="as_entered">As entered</option>
              <option value="level">Level (fully funded)</option>
            </select>
          </div>
        </div>

        {forecastState.loading && !forecast ? (
          <LoadingState label="Computing forecast…" />
        ) : forecastState.error ? (
          <ErrorState error={forecastState.error} onRetry={forecastState.reload} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5 text-left font-medium">Year</th>
                  <th className="px-4 py-2.5 font-medium">Opening</th>
                  <th className="px-4 py-2.5 font-medium">Contribution</th>
                  <th className="px-4 py-2.5 font-medium">Interest</th>
                  <th className="px-4 py-2.5 font-medium">Expenditure</th>
                  <th className="px-4 py-2.5 font-medium">Remaining balance</th>
                </tr>
              </thead>
              <tbody>
                {(forecast?.years ?? []).map((y) => (
                  <tr key={y.year} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70">
                    <td className="px-4 py-2 text-left font-medium text-slate-700">{y.year}</td>
                    <td className="px-4 py-2 text-slate-600">{money2(y.openingBalance)}</td>
                    <td className="px-4 py-2 text-emerald-700">{money2(y.contribution)}</td>
                    <td className="px-4 py-2 text-slate-600">{money2(y.interest)}</td>
                    <td className="px-4 py-2 text-slate-600">
                      {y.expenditure > 0 ? money2(y.expenditure) : '—'}
                    </td>
                    <td
                      className={`px-4 py-2 font-medium ${
                        y.closingBalance < 0 ? 'text-red-600' : 'text-slate-900'
                      }`}
                    >
                      {money2(y.closingBalance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Line items */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Line items</h2>
            <p className="text-xs text-slate-500">Per-year replacement expenses and contributions.</p>
          </div>
          {canEdit && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleGenerate}
                disabled={generating}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                title="Generate replacement items from the building's assets"
              >
                {generating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                Generate from assets
              </button>
              <button
                type="button"
                onClick={() => setEditorItem({ mode: 'new' })}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
              >
                <Plus className="h-4 w-4" />
                Add item
              </button>
            </div>
          )}
        </div>

        {items.length === 0 ? (
          <EmptyState
            title="No line items yet"
            message="Add per-year expenses and contributions, or generate a replacement forecast from the building's assets."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5 text-left font-medium">Year</th>
                  <th className="px-4 py-2.5 text-left font-medium">Description</th>
                  <th className="px-4 py-2.5 text-right font-medium">Expense</th>
                  <th className="px-4 py-2.5 text-right font-medium">Contribution</th>
                  {canEdit && <th className="px-4 py-2.5" />}
                </tr>
              </thead>
              <tbody>
                {[...items]
                  .sort((a, b) => a.year - b.year || (a.description || '').localeCompare(b.description || ''))
                  .map((it) => (
                    <tr key={it.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-700">{it.year}</td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {it.description || <span className="text-slate-400">—</span>}
                        {it.assetId && (
                          <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                            asset
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-900">{money2(it.expense)}</td>
                      <td className="px-4 py-2.5 text-right text-emerald-700">{money2(it.contribution)}</td>
                      {canEdit && (
                        <td className="px-4 py-2.5">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setEditorItem({ mode: 'edit', item: it })}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                              title="Edit"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setToDelete(it)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600"
                              title="Delete"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editorItem && (
        <ItemEditor
          planId={id}
          plan={plan}
          mode={editorItem.mode}
          item={editorItem.item}
          onClose={() => setEditorItem(null)}
          onSaved={() => {
            setEditorItem(null);
            refresh();
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete line item?"
        message={toDelete ? `The ${toDelete.year} item will be removed from this plan.` : ''}
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        busy={deleting}
        onConfirm={handleDeleteItem}
        onCancel={() => setToDelete(null)}
      />

      <ConfirmDialog
        open={planDelete}
        title="Archive reserve fund plan?"
        message={`“${plan.name}” will be hidden from the reserve funds list. Nothing is deleted — the plan and all its line items are preserved and can be restored.`}
        confirmLabel={deleting ? 'Archiving…' : 'Archive plan'}
        busy={deleting}
        onConfirm={handleDeletePlan}
        onCancel={() => setPlanDelete(false)}
      />
    </div>
  );
}

// --- imported spreadsheet: a dynamic view generated from the upload --------
//
// The whole point of Task 7: this renders the STRUCTURE that was imported, not a fixed template.
// The years, the categories and the income/expense grouping all come from the parsed spreadsheet,
// so two different consultants' spreadsheets each render as themselves.
function ImportedPlanSection({ imported, analysis, canEdit, onReanalyze }) {
  const years = imported.years || [];
  const groups = { income: [], expense: [], other: [] };
  for (const c of imported.categories || []) (groups[c.group] || groups.other).push(c);
  const yt = imported.yearlyTotals || { income: {}, expense: {}, net: {} };
  const cell = (v) => (v === undefined || v === null ? '—' : money2(v));

  const GROUP_LABEL = { income: 'Income', expense: 'Expenses', other: 'Other' };

  return (
    <section className="mb-6 overflow-hidden rounded-xl border border-primary/30 bg-primary/[0.03] shadow-sm">
      <div className="flex flex-col gap-3 border-b border-primary/20 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Upload className="h-4 w-4 text-primary" />
            Imported plan
            {imported.sourceFormat && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-500">
                {imported.sourceFormat}
              </span>
            )}
          </h2>
          <p className="text-xs text-slate-500">
            {imported.filename ? `${imported.filename} — ` : ''}
            {years.length} year(s), {(imported.categories || []).length} categor(y/ies) detected
            {imported.sheetName ? ` · sheet “${imported.sheetName}”` : ''}
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={onReanalyze}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            title="Re-run the analysis (e.g. after connecting an AI provider)"
          >
            <Sparkles className="h-4 w-4" />
            Re-analyse
          </button>
        )}
      </div>

      {/* AI / deterministic analysis */}
      {analysis && (
        <div className="border-b border-primary/20 px-5 py-4">
          {analysis.narrative ? (
            <p className="whitespace-pre-wrap text-sm text-slate-700">{analysis.narrative}</p>
          ) : (
            <p className="text-xs text-slate-500">
              {analysis.ai?.reason
                ? `${analysis.ai.reason} The figures below are computed directly from the spreadsheet.`
                : 'Figures below are computed directly from the spreadsheet.'}
            </p>
          )}
          {analysis.summary && (
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard label="Total income" value={money2(analysis.summary.totalIncome)} tone="good" />
              <StatCard label="Total expense" value={money2(analysis.summary.totalExpense)} />
              <StatCard
                label="Net"
                value={money2(analysis.summary.net)}
                tone={analysis.summary.net < 0 ? 'bad' : 'good'}
              />
              <StatCard
                label="Expense trend"
                value={
                  analysis.trends?.expense
                    ? `${analysis.trends.expense.direction}${
                        analysis.trends.expense.cagrPct != null ? ` (${analysis.trends.expense.cagrPct}%/yr)` : ''
                      }`
                    : '—'
                }
              />
            </div>
          )}
        </div>
      )}

      {/* Yearly summary + detected categories, across the imported years */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-right text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="px-4 py-2.5 text-left font-medium">Category</th>
              {years.map((y) => (
                <th key={y} className="px-4 py-2.5 font-medium">{y}</th>
              ))}
              <th className="px-4 py-2.5 font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {['income', 'expense', 'other'].map((group) =>
              groups[group].length === 0 ? null : (
                <React.Fragment key={group}>
                  <tr className="bg-slate-50/70">
                    <td
                      className="px-4 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500"
                      colSpan={years.length + 2}
                    >
                      {GROUP_LABEL[group]}
                    </td>
                  </tr>
                  {groups[group].map((c, i) => (
                    <tr key={`${group}-${i}`} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70">
                      <td className="px-4 py-2 text-left text-slate-700">{c.label}</td>
                      {years.map((y) => (
                        <td key={y} className="px-4 py-2 text-slate-600">{cell(c.values?.[y])}</td>
                      ))}
                      <td className="px-4 py-2 font-medium text-slate-900">{money2(c.total)}</td>
                    </tr>
                  ))}
                </React.Fragment>
              )
            )}
            {/* Yearly totals computed from the categories */}
            <tr className="border-t-2 border-slate-200 bg-white font-medium">
              <td className="px-4 py-2 text-left text-emerald-700">Total income</td>
              {years.map((y) => (
                <td key={y} className="px-4 py-2 text-emerald-700">{cell(yt.income?.[y])}</td>
              ))}
              <td className="px-4 py-2" />
            </tr>
            <tr className="bg-white font-medium">
              <td className="px-4 py-2 text-left text-slate-700">Total expenses</td>
              {years.map((y) => (
                <td key={y} className="px-4 py-2 text-slate-700">{cell(yt.expense?.[y])}</td>
              ))}
              <td className="px-4 py-2" />
            </tr>
            <tr className="bg-white font-semibold">
              <td className="px-4 py-2 text-left">Net</td>
              {years.map((y) => (
                <td key={y} className={`px-4 py-2 ${(yt.net?.[y] ?? 0) < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                  {cell(yt.net?.[y])}
                </td>
              ))}
              <td className="px-4 py-2" />
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

// --- inline item add/edit modal --------------------------------------------
function ItemEditor({ planId, plan, mode, item, onClose, onSaved }) {
  const toast = useToast();
  const isEdit = mode === 'edit';
  const [form, setForm] = useState(
    isEdit ? itemToForm(item) : emptyItemForm({ year: String(plan.planStartYear) })
  );
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const setField = (name) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const clientErrors = validateItemForm(form, {
      planStartYear: plan.planStartYear,
      horizonYears: plan.horizonYears,
    });
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      return;
    }
    setSaving(true);
    try {
      const payload = itemToPayload(form);
      if (isEdit) await reserveFundsApi.updateItem(planId, item.id, payload);
      else await reserveFundsApi.createItem(planId, payload);
      toast.success(isEdit ? 'Item updated' : 'Item added');
      onSaved();
    } catch (err) {
      const { fieldErrors, formError } = mapServerErrors(err, Object.keys(emptyItemForm()));
      setErrors(fieldErrors);
      toast.error(formError || err?.response?.data?.error?.message || 'Could not save the item');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white shadow-xl">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            {isEdit ? 'Edit line item' : 'Add line item'}
          </h3>
        </div>
        <form onSubmit={submit} className="space-y-4 px-5 py-5">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Year" htmlFor="year" required error={errors.year}>
              <TextInput
                id="year"
                type="number"
                value={form.year}
                onChange={setField('year')}
                error={errors.year}
              />
            </Field>
            <Field label="Expense" htmlFor="expense" required error={errors.expense}>
              <TextInput
                id="expense"
                type="number"
                step="0.01"
                value={form.expense}
                onChange={setField('expense')}
                error={errors.expense}
              />
            </Field>
          </div>
          <Field label="Contribution" htmlFor="contribution" required error={errors.contribution}>
            <TextInput
              id="contribution"
              type="number"
              step="0.01"
              value={form.contribution}
              onChange={setField('contribution')}
              error={errors.contribution}
            />
          </Field>
          <Field label="Description" htmlFor="description" error={errors.description}>
            <TextInput
              id="description"
              value={form.description}
              onChange={setField('description')}
              error={errors.description}
              placeholder="e.g. Roof membrane replacement"
              maxLength={255}
            />
          </Field>
          <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-60"
            >
              {saving ? 'Saving…' : isEdit ? 'Save' : 'Add'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

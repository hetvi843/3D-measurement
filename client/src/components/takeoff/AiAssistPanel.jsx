// ASC 3D Takeoff — AI Assist panel (TASKS 9, 11, 14, 15).
//
// The review surface. The AI has proposed; nothing has been created. Everything here exists to
// make the user's decision easy and reversible:
//
//   Detect → Suggest → Overlay on the drawing → User edits → Approve → Measurement
//
// The rules the UI enforces, visibly:
//   • Every proposal is PENDING. There is no "the AI already saved it" state.
//   • Confidence is shown as a colour (green / yellow / red) AND as a number, because a colour
//     alone is not an explanation.
//   • "Approve all" sweeps the high and medium proposals. A RED one is never swept — it has to
//     be opened and approved on its own. That is the whole point of the band.
//   • With NO AI provider connected, this panel shows an empty state and NOTHING ELSE. It does
//     not run, it does not produce proposals, and it does not pretend. (It used to fall back to a
//     "mock" provider that invented plausible spaces — that provider has been deleted.)
//   • Reclassifying one space offers to teach the project (TASK 11), and the sweep it offers is
//     itself an approval, not an action.

import React, { useMemo, useState } from 'react';
import {
  Sparkles,
  Loader2,
  Check,
  X,
  AlertTriangle,
  Info,
  BookOpen,
  Brain,
  Layers,
  ScanSearch,
  Wand2,
  ChevronRight,
  PlugZap,
  ShieldCheck,
  Boxes,
  Crosshair,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import FloatingPanel from '../ui/FloatingPanel';
import LegendEditor from './LegendEditor';
import KnowledgePanel from './KnowledgePanel';
import { useAuth } from '../../context/AuthContext';
import { hasRole } from '../../utils/user';

// "Legend" meant nothing on its own — the client asked what it even was, which is the correct
// question. It is the drawing's own SYMBOL KEY: the table on the sheet that says what "SL", "B"
// or "P" stand for. Detected entries are suggestions FROM THIS SHEET; approving one teaches the
// project, and from then on every space labelled with that code classifies itself.
const TABS = [
  { id: 'proposals', label: 'Spaces', icon: Layers },
  { id: 'legend', label: 'Symbols', icon: BookOpen },
  { id: 'knowledge', label: 'Knowledge', icon: Brain },
];

const BAND_STYLE = {
  high: {
    dot: 'bg-emerald-500',
    ring: 'border-emerald-300 dark:border-emerald-800',
    text: 'text-emerald-700 dark:text-emerald-400',
    label: 'High',
  },
  medium: {
    dot: 'bg-amber-500',
    ring: 'border-amber-300 dark:border-amber-800',
    text: 'text-amber-700 dark:text-amber-400',
    label: 'Medium',
  },
  low: {
    dot: 'bg-red-500',
    ring: 'border-red-300 dark:border-red-800',
    text: 'text-red-700 dark:text-red-400',
    label: 'Low',
  },
};

export default function AiAssistPanel({
  open,
  onClose,
  assist,
  selectedProposalId,
  onSelectProposal,
  canAnalyze,
  analyzeBlockedReason,
}) {
  const {
    status,
    knowledge,
    ontology,
    run,
    proposals,
    legend,
    progress,
    error,
    clearError,
    analyze,
    detectSimilar,
    updateProposal,
    approve,
    reject,
    learning,
    correctAndLearn,
    applyLearned,
    dismissLearned,
    saveLegend,
    saveKnowledge,
  } = assist;

  const { user } = useAuth();
  const [tab, setTab] = useState('proposals');
  const [busy, setBusy] = useState(false);

  // `status` is null only while the capability report is still loading. Treat that as "not yet
  // known" rather than "not connected", so the panel doesn't flash an empty state at a user whose
  // provider is perfectly fine.
  const connected = status ? status.configured : true;
  const isAdmin = hasRole(user, ['COMPANY_ADMIN']);

  const bulk = useMemo(() => proposals.filter((p) => p.bulkApprovable), [proposals]);
  const lowConfidence = useMemo(() => proposals.filter((p) => !p.bulkApprovable), [proposals]);

  const runAction = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <FloatingPanel
      id="ai-assist"
      open={open}
      onClose={onClose}
      title="AI Assist"
      icon={<Sparkles className="h-4 w-4 flex-shrink-0 text-primary" />}
      defaultGeometry={{ x: 80, y: 96, width: 400, height: 620 }}
      actions={
        status && (
          <span
            title={
              status.configured
                ? `Live analysis · ${status.provider} · ${status.model}`
                : status.reason
            }
            className={`mr-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
              status.configured
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
            }`}
          >
            {status.configured ? status.provider : 'Not connected'}
          </span>
        )
      }
      footer={
        connected && tab === 'proposals' && proposals.length > 0 ? (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || bulk.length === 0}
              onClick={() => runAction(() => approve(bulk.map((p) => p.id)))}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              title={
                lowConfidence.length > 0
                  ? `${lowConfidence.length} low-confidence proposal(s) are excluded — approve those individually.`
                  : 'Approve every proposal and create the measurements'
              }
            >
              <Check className="h-4 w-4" />
              Approve {bulk.length}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(() => reject(proposals.map((p) => p.id)))}
              className="rounded-md border border-input px-3 py-2 text-sm hover:bg-accent disabled:opacity-50"
            >
              Reject all
            </button>
          </div>
        ) : null
      }
    >
      {/* --- NO PROVIDER CONNECTED ----------------------------------------- */}
      {/* The honest empty state. There is no Analyse button, because there is nothing to analyse
          with: no proposals are generated, no mock is substituted, and the panel does not imply
          that an AI is working. It says what is missing, who can fix it, and — because it matters
          — what still works without it. */}
      {status && !status.configured ? (
        <NotConnected reason={status.reason} isAdmin={isAdmin} />
      ) : (
        <>
      {/* --- tabs ---------------------------------------------------------- */}
      <div className="mb-3 flex gap-1 rounded-lg bg-muted p-1">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              tab === id
                ? 'bg-background shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
            {id === 'legend' && legend.length > 0 && (
              <span className="ml-0.5 rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                {legend.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={clearError} className="rounded p-0.5 hover:bg-destructive/20">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {tab === 'proposals' && (
        <ProposalsTab
          run={run}
          proposals={proposals}
          progress={progress}
          ontology={ontology}
          busy={busy}
          canAnalyze={canAnalyze}
          analyzeBlockedReason={analyzeBlockedReason}
          selectedProposalId={selectedProposalId}
          onSelectProposal={onSelectProposal}
          onAnalyze={() => runAction(analyze)}
          onApprove={(id, force) => runAction(() => approve([id], { force }))}
          onReject={(id) => runAction(() => reject([id]))}
          onRename={(id, label) => updateProposal(id, { label })}
          onClassify={(proposal, typeId) => runAction(() => correctAndLearn(proposal, typeId || null))}
          onFindSimilar={(proposal) =>
            runAction(() =>
              detectSimilar({ points: proposal.points, label: proposal.rawLabel || proposal.label })
            )
          }
          learning={learning}
          onApplyLearned={() => runAction(applyLearned)}
          onDismissLearned={dismissLearned}
        />
      )}

      {tab === 'legend' && (
        <LegendEditor
          suggestions={legend}
          knowledge={knowledge}
          ontology={ontology}
          busy={busy}
          onApprove={(entries) => runAction(() => saveLegend(entries, true))}
          onSave={(next) => runAction(() => saveKnowledge(next))}
        />
      )}

      {tab === 'knowledge' && (
        <KnowledgePanel
          knowledge={knowledge}
          busy={busy}
          onSave={(next) => runAction(() => saveKnowledge(next))}
        />
      )}
        </>
      )}
    </FloatingPanel>
  );
}

/**
 * What the panel shows when no AI provider is connected.
 *
 * This replaces a "mock" analysis that produced plausible-looking spaces from a fake provider —
 * results a quantity surveyor could have approved into a real measurement, on a real project,
 * believing an AI had read the drawing. Nothing here runs, and nothing here is fabricated.
 *
 * It is also careful to be *accurate about what still works*: geometry tracing, OCR, symbol
 * detection and knowledge search are not AI, do not need a provider, and are unaffected. Telling
 * the user the platform is dead without one would be its own kind of dishonesty.
 */
function NotConnected({ reason, isAdmin }) {
  return (
    <div className="flex flex-col items-center gap-4 py-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <PlugZap className="h-6 w-6" />
      </div>

      <div>
        <h4 className="text-sm font-semibold">No AI provider is connected</h4>
        <p className="mx-auto mt-1.5 max-w-xs text-xs text-muted-foreground">
          {reason ||
            'AI Assist needs a provider to read this drawing. Nothing is analysed until one is connected.'}
        </p>
      </div>

      {isAdmin ? (
        <Link
          to="/settings/ai"
          className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Connect a provider
        </Link>
      ) : (
        <p className="text-xs text-muted-foreground">
          Ask a workspace administrator to connect one in Settings → AI Configuration.
        </p>
      )}

      <div className="w-full rounded-md border border-border bg-muted/40 p-3 text-left">
        <h5 className="flex items-center gap-1.5 text-xs font-semibold">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          What still works without one
        </h5>
        <ul className="mt-1.5 space-y-1 text-xs text-muted-foreground">
          <li>• Drawing, measuring, calibration and export — all unchanged.</li>
          <li>• Reading the drawing&rsquo;s own text and line work (that is the PDF, not an AI).</li>
          <li>• Searching the Knowledge Base for manuals, specs and codes.</li>
        </ul>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ProposalsTab({
  run,
  proposals,
  progress,
  ontology,
  busy,
  canAnalyze,
  analyzeBlockedReason,
  selectedProposalId,
  onSelectProposal,
  onAnalyze,
  onApprove,
  onReject,
  onRename,
  onClassify,
  onFindSimilar,
  learning,
  onApplyLearned,
  onDismissLearned,
}) {
  const groups = useMemo(() => groupProposals(proposals), [proposals]);

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={onAnalyze}
        disabled={progress.running || busy || !canAnalyze}
        title={canAnalyze ? 'Analyse this page' : analyzeBlockedReason}
        className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-3 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {progress.running ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            {progress.stage}
          </>
        ) : (
          <>
            <ScanSearch className="h-4 w-4" />
            {proposals.length > 0 ? 'Re-analyse this page' : 'Analyse this page'}
          </>
        )}
      </button>

      {!canAnalyze && analyzeBlockedReason && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          {analyzeBlockedReason}
        </p>
      )}

      {run && <RunSummary run={run} />}

      {/* TASK 11 — what the AI just learned, offered for approval, never applied silently. */}
      {learning && (
        <div className="rounded-md border border-primary/40 bg-primary/5 p-3">
          <div className="flex items-start gap-2">
            <Wand2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
            <div className="flex-1 text-sm">
              <p className="font-medium">{learning.message}</p>
              <ul className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                {learning.similar.map((s) => (
                  <li key={s.proposalId} className="flex items-center gap-1">
                    <ChevronRight className="h-3 w-3" />
                    <span className="font-medium">{s.label}</span>
                    <span>→ {s.to.buildingElementName}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={onApplyLearned}
              disabled={busy}
              className="flex-1 rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              Apply to {learning.similar.length}
            </button>
            <button
              type="button"
              onClick={onDismissLearned}
              className="rounded border border-input px-2 py-1 text-xs hover:bg-accent"
            >
              Not now
            </button>
          </div>
        </div>
      )}

      {proposals.length === 0 && !progress.running && (
        <p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          No proposals yet. Analyse the page and every space the AI finds will appear here — and on
          the drawing — for you to review. Nothing is created until you approve it.
        </p>
      )}

      {/* TASK 5 — proposals arrive as logical GROUPS, not a flat list of isolated polygons.
          The grouping comes from the shared building ontology the proposal was classified into
          (Garage, Parking, Walkway, Roof …), so it is the same taxonomy the measurements, the
          assets and the export already use — there is no second classification here. */}
      {groups.map((group) => (
        <div key={group.key} className="space-y-2">
          {groups.length > 1 && (
            <div className="flex items-center gap-2 pt-1">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {group.label}
              </h4>
              <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium text-muted-foreground">
                {group.items.length}
              </span>
              <div className="h-px flex-1 bg-border" />
            </div>
          )}
          <ul className="space-y-2">
            {group.items.map((proposal) => (
              <ProposalCard
                key={proposal.id}
                proposal={proposal}
                ontology={ontology}
                busy={busy}
                selected={proposal.id === selectedProposalId}
                onSelect={() => onSelectProposal(proposal.id)}
                onApprove={onApprove}
                onReject={onReject}
                onRename={onRename}
                onClassify={onClassify}
                onFindSimilar={onFindSimilar}
              />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * Group proposals by the logical object they belong to (TASK 5).
 *
 * `groupKey`/`groupLabel` are resolved on the server from the SHARED ONTOLOGY — the element
 * category first, then the element type, then any grouping the model itself reported, and only
 * then "Unclassified". Nothing is classified here; this arranges what the classifier decided.
 * Unclassified sorts last, because it is the pile that needs work rather than the headline.
 */
function groupProposals(proposals) {
  const map = new Map();
  for (const proposal of proposals) {
    const key = proposal.groupKey || 'unclassified';
    if (!map.has(key)) {
      map.set(key, { key, label: proposal.groupLabel || 'Unclassified', items: [] });
    }
    map.get(key).items.push(proposal);
  }
  return [...map.values()].sort((a, b) => {
    if (a.key === 'unclassified') return 1;
    if (b.key === 'unclassified') return -1;
    return a.label.localeCompare(b.label);
  });
}

/**
 * What actually happened in this run — where the TEXT came from, where the GEOMETRY came from,
 * and which model read the drawing.
 *
 * `geometry.source` is the answer to the old, useless "No vector line work available for this
 * page" warning. A boundary traced from a CAD file's own line work and a boundary read off a scan
 * by image segmentation are both legitimate — and they deserve very different amounts of trust.
 * The user should never have to guess which one they are looking at.
 */
const GEOMETRY_SOURCE = {
  'pdf-vector': {
    label: 'the PDF’s own line work',
    tone: 'text-emerald-700 dark:text-emerald-400',
    detail: 'Exact geometry, read straight from the drawing file.',
  },
  'raster-segmentation': {
    label: 'image segmentation',
    tone: 'text-amber-700 dark:text-amber-400',
    detail:
      'This page has no vector data (it is a scan, or it predates vector extraction), so its walls ' +
      'were traced from the image. Check each boundary before approving it — and re-attach the ' +
      'original PDF to this drawing for exact geometry.',
  },
  failed: {
    label: 'labels only',
    tone: 'text-red-700 dark:text-red-400',
    detail:
      'Neither vector line work nor a readable image was available, so spaces were estimated from ' +
      'the text labels alone. Every boundary needs reshaping.',
  },
  none: { label: 'none', tone: 'text-muted-foreground', detail: null },
};

function RunSummary({ run }) {
  const geometry = GEOMETRY_SOURCE[run.boundaries?.geometry?.source] ?? null;

  return (
    <div className="space-y-1.5 rounded-md border border-border bg-muted/40 p-2 text-xs">
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
        <span>
          Text: <strong className="text-foreground">{run.ocrEngine}</strong>
        </span>
        {geometry && (
          <span>
            Geometry: <strong className={geometry.tone}>{geometry.label}</strong>
          </span>
        )}
        <span>
          AI: <strong className="text-foreground">{run.provider ?? 'none'}</strong>
        </span>
        {run.durationMs != null && <span>{(run.durationMs / 1000).toFixed(1)}s</span>}
      </div>

      {geometry?.detail && run.boundaries?.geometry?.source !== 'pdf-vector' && (
        <p className={`text-[11px] leading-snug ${geometry.tone}`}>{geometry.detail}</p>
      )}

      {(run.warnings ?? []).map((warning, i) => (
        <p key={i} className="flex items-start gap-1 text-[11px] leading-snug text-muted-foreground">
          <Info className="mt-0.5 h-3 w-3 flex-shrink-0" />
          {warning}
        </p>
      ))}
    </div>
  );
}

function ProposalCard({
  proposal,
  ontology,
  busy,
  selected,
  onSelect,
  onApprove,
  onReject,
  onRename,
  onClassify,
  onFindSimilar,
}) {
  const band = BAND_STYLE[proposal.band] ?? BAND_STYLE.low;
  const [expanded, setExpanded] = useState(false);
  const requiresIndividual = !proposal.bulkApprovable;

  return (
    <li
      // TASKS 4/8 — clicking anywhere on the card highlights the geometry, zooms to it and
      // centres the canvas on it. Review before approval is the whole point: the user should be
      // looking at the shape they are about to accept, not hunting for it.
      onClick={onSelect}
      title="Show this on the drawing"
      className={`cursor-pointer rounded-md border-2 bg-background p-2 transition-shadow ${
        selected ? 'border-primary shadow-md ring-2 ring-primary/20' : band.ring
      }`}
    >
      <div className="flex items-center gap-2">
        <span className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${band.dot}`} />

        <input
          value={proposal.label}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onRename(proposal.id, e.target.value)}
          className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium hover:border-input focus:border-input focus:bg-background focus:outline-none"
        />

        {/* A length detection is a different quantity from an area one, and mislabelling it in
            the review list would carry straight into the export. */}
        {proposal.closed === false && (
          <span
            title="An open path — this measures LENGTH, not area"
            className="flex-shrink-0 rounded bg-cyan-100 px-1 text-[10px] font-bold uppercase text-cyan-800 dark:bg-cyan-900/40 dark:text-cyan-300"
          >
            Length
          </span>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
          title="Zoom to this on the drawing"
          className="flex-shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          title="See how this confidence is made up"
          className={`flex-shrink-0 rounded px-1 text-xs font-medium hover:bg-accent ${band.text}`}
        >
          {Math.round(proposal.confidence * 100)}%
        </button>
      </div>

      {/* TASK 1 — the two review signals the clean-up pass produces. An overlap means approving
          both would double-count the shared area, which is the failure a surveyor cannot afford
          to discover after the fact. */}
      {proposal.overlaps?.length > 0 && (
        <p className="mt-1.5 flex items-start gap-1 rounded bg-amber-50 p-1.5 text-[11px] leading-snug text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" />
          <span>
            Overlaps {proposal.overlaps.join(', ')} — approving both double-counts the shared area.
          </span>
        </p>
      )}
      {proposal.corroborated && !proposal.overlaps?.length && (
        <p className="mt-1.5 flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
          <ShieldCheck className="h-3 w-3 flex-shrink-0" />
          Traced independently by two sources.
        </p>
      )}

      <div className="mt-1.5 flex items-center gap-1.5">
        {proposal.color && (
          <span
            className="h-4 w-4 flex-shrink-0 rounded border border-border"
            style={{ backgroundColor: proposal.color }}
          />
        )}
        <select
          value={proposal.buildingElementTypeId ?? ''}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onClassify(proposal, e.target.value)}
          disabled={busy}
          className="min-w-0 flex-1 rounded border border-input bg-background px-1.5 py-1 text-xs"
        >
          <option value="">Unclassified</option>
          {ontology.types.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-1 flex items-center justify-between">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          className="text-[11px] text-muted-foreground hover:text-foreground"
        >
          {expanded ? 'Hide' : 'Why?'}
        </button>

        {/* Use this room as the reference and find the others like it — a geometry search over the
            page (shape, size, label code, text position) before any model is asked. */}
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onFindSimilar?.(proposal);
          }}
          title="Find rooms similar to this one across the drawing"
          className="flex items-center gap-1 text-[11px] font-medium text-primary hover:underline disabled:opacity-50"
        >
          <Boxes className="h-3 w-3" />
          Find similar
        </button>
      </div>

      {expanded && (
        <div className="mt-1 space-y-1.5 rounded bg-muted/50 p-1.5 text-[11px] leading-snug text-muted-foreground">
          {/* TASK 10 — what the confidence is actually made of, and why. */}
          <ConfidenceBreakdown breakdown={proposal.confidenceBreakdown} factors={proposal.confidenceFactors} />

          {proposal.reasoning && <p>{proposal.reasoning}</p>}
          <p>
            Boundary from: <strong>{sourceLabel(proposal.source)}</strong>
          </p>
          {proposal.matchedBy && proposal.matchedBy !== 'none' && (
            <p>
              Classified by: <strong>{matchLabel(proposal.matchedBy)}</strong>
              {proposal.matchedOn ? ` (“${proposal.matchedOn}”)` : ''}
            </p>
          )}
        </div>
      )}

      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onApprove(proposal.id, requiresIndividual);
          }}
          title={
            requiresIndividual
              ? 'Low confidence — approving this one is an explicit decision'
              : 'Approve and create the measurement'
          }
          className="flex flex-1 items-center justify-center gap-1 rounded bg-emerald-600 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Check className="h-3 w-3" />
          Approve
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onReject(proposal.id);
          }}
          className="flex items-center justify-center gap-1 rounded border border-input px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
        >
          <X className="h-3 w-3" />
          Reject
        </button>
      </div>
    </li>
  );
}

/**
 * The confidence, decomposed — the answer to the client's "what is 97?". Three independent
 * certainties (of the SHAPE, the TEXT, and the CLASSIFICATION), an overall, and the reasons.
 * A dash means "not applicable" (e.g. no label was read), which is honest, not zero.
 */
function ConfidenceBreakdown({ breakdown, factors }) {
  if (!breakdown) return null;
  const rows = [
    { label: 'Geometry', value: breakdown.geometry },
    { label: 'OCR', value: breakdown.ocr },
    { label: 'Classification', value: breakdown.classification },
    { label: 'Overall', value: breakdown.overall, strong: true },
  ];
  return (
    <div className="space-y-1 rounded border border-border bg-background/60 p-1.5">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center gap-2">
          <span className={`w-24 flex-shrink-0 ${row.strong ? 'font-semibold text-foreground' : ''}`}>{row.label}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            {row.value != null && (
              <div
                className={`h-full rounded-full ${row.value >= 0.85 ? 'bg-emerald-500' : row.value >= 0.6 ? 'bg-amber-500' : 'bg-red-500'}`}
                style={{ width: `${Math.round(row.value * 100)}%` }}
              />
            )}
          </div>
          <span className={`w-9 flex-shrink-0 text-right tabular-nums ${row.strong ? 'font-semibold text-foreground' : ''}`}>
            {row.value == null ? '—' : `${Math.round(row.value * 100)}%`}
          </span>
        </div>
      ))}
      {Array.isArray(factors) && factors.length > 0 && (
        <ul className="mt-1 space-y-0.5 border-t border-border pt-1">
          {factors.map((factor, i) => (
            <li key={i} className="flex items-start gap-1">
              <span className={factor.ok ? 'text-emerald-600' : 'text-amber-600'}>{factor.ok ? '✓' : '!'}</span>
              <span>{factor.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function sourceLabel(source) {
  if (!source) return 'unknown';
  if (source.startsWith('geometry-reference')) return 'a geometric match to your reference room';
  if (source.startsWith('geometry-unlabelled')) return 'the drawing’s wall lines (no label found)';
  if (source.startsWith('geometry')) return 'the drawing’s own wall lines';
  if (source.startsWith('model:')) return `the ${source.slice(6)} vision model`;
  if (source === 'label-cell') return 'an estimate from the label position — reshape it';
  return source;
}

function matchLabel(matchedBy) {
  return (
    {
      'knowledge-legend': 'this project’s legend',
      'knowledge-rule': 'a project rule',
      'exact-code': 'an exact element match',
      'exact-name': 'an exact element match',
      'token-match': 'a word in the label',
      'normalized-match': 'a close element match',
      user: 'you',
    }[matchedBy] ?? matchedBy
  );
}

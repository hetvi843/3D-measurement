// ASC 3D Takeoff — Drawing Symbols (the drawing's symbol key).
//
// WHAT THIS IS, since "Legend" told nobody anything — which is exactly what the client asked.
//
// Architectural drawings label their spaces with codes, not names: a room is marked "SL 104", a
// balcony "B", a parking stall "P". What those codes MEAN is printed on the sheet, in a table
// usually called the legend. This panel is that table: the symbols found on this drawing, and
// what the project has decided each one means.
//
//     Detected on this sheet     SL  →  Strata Lot        Approve?   [✓] [✗]
//     Approved                   →  saved into the project's knowledge, and from that moment every
//                                   space labelled "SL …" classifies itself as a Strata Lot — on
//                                   this page, and on every drawing added to the project later.
//
// That is the entire point of it: approve a symbol once, and the platform stops asking you what
// it means. It is how one drawing's shorthand becomes the project's vocabulary.
//
// Two sections, and the distinction between them is load-bearing:
//   DETECTED     what was read off THIS sheet. Not in effect. Nothing classifies by a suggestion.
//   THE PROJECT'S SYMBOLS   what the project KNOWS. A person put it there. The classifier acts on it.
//
// ORPHAN ENTRIES — the bug the client reported. Suggestions used to include junk: a key with an
// empty meaning, a key mapped to a dimension, a "symbol" that was really a title-block field. The
// root cause was in the parser (it read the WHOLE SHEET as if it were a legend table — see
// server/src/ai/legend/legendParser.js), and it is fixed there. This component defends the same
// invariant at the boundary: an entry with nothing usable in it is never rendered, because asking
// a user to adjudicate a row that means nothing is work we invented for them.

import React, { useState } from 'react';
import { Check, X, Plus, Trash2, Sparkles, BookOpen, Pencil } from 'lucide-react';

/** An entry a user can actually act on: it has a symbol, and that symbol means something. */
const isUsable = (entry) =>
  Boolean(String(entry?.abbreviation || '').trim()) && Boolean(String(entry?.meaning || '').trim());

export default function LegendEditor({
  suggestions = [],
  knowledge,
  ontology,
  onApprove,
  onSave,
  busy = false,
}) {
  // Nothing empty is ever shown. If a malformed row reaches the client — from an older analysis
  // stored before the parser was fixed, say — it is hidden rather than presented for approval.
  const detected = suggestions.filter(isUsable);
  const entries = (knowledge?.legend ?? []).filter(isUsable);
  const [draft, setDraft] = useState(null); // an entry being added/edited by hand

  const approveOne = (suggestion, elementCode = null) =>
    onApprove([{ ...suggestion, buildingElementTypeCode: elementCode ?? suggestion.buildingElementTypeCode ?? null }]);

  const approveAll = () => onApprove(detected);

  const removeEntry = (abbreviation) =>
    onSave({
      ...knowledge,
      legend: entries.filter((e) => e.abbreviation !== abbreviation),
    });

  const upsertEntry = (entry) => {
    const others = entries.filter((e) => e.abbreviation !== entry.abbreviation);
    onSave({ ...knowledge, legend: [...others, { ...entry, source: 'user', approved: true, confidence: 1 }] });
    setDraft(null);
  };

  return (
    <div className="space-y-5">
      {/* --- AI suggestions, awaiting approval -------------------------------- */}
      {detected.length > 0 && (
        <section>
          <header className="mb-2 flex items-center justify-between">
            <h4 className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles className="h-4 w-4 text-amber-500" />
              Detected on this sheet
              <span className="rounded-full bg-amber-100 px-1.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                {detected.length}
              </span>
            </h4>
            <button
              type="button"
              onClick={approveAll}
              disabled={busy}
              className="rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              Approve all
            </button>
          </header>

          <p className="mb-2 text-xs text-muted-foreground">
            Symbols read from this drawing — its legend table and the codes printed on the plan. Not
            in effect yet — nothing is classified by a suggestion until you approve it.
          </p>

          <ul className="space-y-2">
            {detected.map((suggestion) => (
              <li
                key={suggestion.abbreviation}
                className="rounded-md border border-amber-200 bg-amber-50/60 p-2 dark:border-amber-900/50 dark:bg-amber-950/20"
              >
                <div className="flex items-start gap-2">
                  <code className="rounded bg-background px-1.5 py-0.5 text-xs font-bold">
                    {suggestion.abbreviation}
                  </code>
                  <span className="text-muted-foreground">→</span>
                  <span className="flex-1 text-sm">{suggestion.meaning}</span>
                  <ConfidenceDot band={suggestion.band} confidence={suggestion.confidence} />
                </div>

                <div className="mt-2 flex items-center gap-2">
                  <select
                    defaultValue={suggestion.buildingElementTypeCode ?? ''}
                    onChange={(e) => {
                      suggestion.buildingElementTypeCode = e.target.value || null;
                    }}
                    className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-xs"
                    title="Which building element does this abbreviation mean?"
                  >
                    <option value="">Map to a building element…</option>
                    {ontology.types.map((type) => (
                      <option key={type.id} value={type.code}>
                        {type.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => approveOne(suggestion)}
                    disabled={busy}
                    title="Approve — save into this project's Knowledge"
                    className="rounded bg-emerald-600 p-1 text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                </div>

                {suggestion.reasoning && (
                  <p className="mt-1 text-xs italic text-muted-foreground">{suggestion.reasoning}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* --- the project's knowledge (in effect) ------------------------------ */}
      <section>
        <header className="mb-2 flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold">
            <BookOpen className="h-4 w-4 text-primary" />
            This project’s symbols
          </h4>
          <button
            type="button"
            onClick={() => setDraft({ abbreviation: '', meaning: '', buildingElementTypeCode: '' })}
            className="flex items-center gap-1 rounded-md border border-input px-2 py-1 text-xs hover:bg-accent"
          >
            <Plus className="h-3 w-3" />
            Add
          </button>
        </header>

        {entries.length === 0 && !draft && (
          <p className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
            No symbols yet. Approve one detected above, or add it by hand — “B = Balcony”, “SL =
            Strata Lot”. Once a symbol is here, every space labelled with it classifies itself
            automatically, on this drawing and on every drawing added to the project later.
          </p>
        )}

        <ul className="space-y-1.5">
          {entries.map((entry) => (
            <li
              key={entry.abbreviation}
              className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5"
            >
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs font-bold">{entry.abbreviation}</code>
              <span className="text-muted-foreground">→</span>
              <span className="flex-1 truncate text-sm" title={entry.meaning}>
                {entry.meaning}
              </span>
              {entry.buildingElementTypeCode && (
                <span className="truncate rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">
                  {ontology.types.find((t) => t.code === entry.buildingElementTypeCode)?.name ??
                    entry.buildingElementTypeCode}
                </span>
              )}
              <button
                type="button"
                onClick={() => setDraft({ ...entry })}
                title="Edit"
                className="rounded p-1 text-muted-foreground hover:bg-accent"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => removeEntry(entry.abbreviation)}
                title="Remove"
                className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>

        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.abbreviation.trim() || !draft.meaning.trim()) return;
              upsertEntry({
                ...draft,
                abbreviation: draft.abbreviation.trim().toUpperCase(),
                meaning: draft.meaning.trim(),
                buildingElementTypeCode: draft.buildingElementTypeCode || null,
              });
            }}
            className="mt-2 space-y-2 rounded-md border border-primary/40 bg-primary/5 p-2"
          >
            <div className="flex gap-2">
              <input
                autoFocus
                value={draft.abbreviation}
                onChange={(e) => setDraft({ ...draft, abbreviation: e.target.value })}
                placeholder="SL"
                maxLength={16}
                className="w-20 rounded border border-input bg-background px-2 py-1 text-sm font-bold uppercase"
              />
              <input
                value={draft.meaning}
                onChange={(e) => setDraft({ ...draft, meaning: e.target.value })}
                placeholder="Strata Lot"
                className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
              />
            </div>
            <select
              value={draft.buildingElementTypeCode || ''}
              onChange={(e) => setDraft({ ...draft, buildingElementTypeCode: e.target.value })}
              className="w-full rounded border border-input bg-background px-2 py-1 text-xs"
            >
              <option value="">No building element (name only)</option>
              {ontology.types.map((type) => (
                <option key={type.id} value={type.code}>
                  {type.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <button
                type="submit"
                className="flex-1 rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded border border-input px-2 py-1 text-xs hover:bg-accent"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

function ConfidenceDot({ band, confidence }) {
  const color = band === 'high' ? 'bg-emerald-500' : band === 'medium' ? 'bg-amber-500' : 'bg-red-500';
  return (
    <span
      className={`mt-1 h-2 w-2 flex-shrink-0 rounded-full ${color}`}
      title={`${band} confidence (${Math.round((confidence ?? 0) * 100)}%)`}
    />
  );
}

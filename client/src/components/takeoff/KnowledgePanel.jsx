// ASC 3D Takeoff — Project Knowledge editor (TASK 5).
//
// The project's memory, editable. The rules here are DATA, not code — "Ignore north arrows",
// "Use the external perimeter", "Treat P as Parking" are rows the user can add, disable, reword
// or delete, and the AI reads them on every run. A project with different conventions changes
// its rules; nothing in the codebase changes.
//
// `map` rules are the ones that also drive the deterministic classifier ("Treat P as Parking"
// classifies every P as Parking without asking a model). The others are instructions the model
// is given. The kind selector says which is which, so the user knows what a rule will actually do.

import React, { useState } from 'react';
import { Plus, Trash2, Ban, Target, ArrowRightLeft, StickyNote, Save } from 'lucide-react';

const KINDS = [
  { value: 'ignore', label: 'Ignore', icon: Ban, hint: 'Tell the AI to disregard something on the sheet.' },
  { value: 'prefer', label: 'Prefer', icon: Target, hint: 'Tell the AI how to measure or what to favour.' },
  { value: 'map', label: 'Map', icon: ArrowRightLeft, hint: 'e.g. “Treat P as Parking” — this one classifies directly.' },
  { value: 'note', label: 'Note', icon: StickyNote, hint: 'Context for the AI to keep in mind.' },
];

export default function KnowledgePanel({ knowledge, onSave, busy = false }) {
  const [rules, setRules] = useState(() => knowledge?.rules ?? []);
  const [notes, setNotes] = useState(() => knowledge?.notes ?? '');
  const [dirty, setDirty] = useState(false);

  // Re-seed only when the project's knowledge changes on the SERVER — a save or a correction bumps
  // its `version`, and switching projects changes `projectId`. We deliberately do NOT re-seed on
  // every new object reference: a background context refresh that returns the SAME version must
  // not reset the panel and silently discard rules/notes the user is in the middle of typing.
  // (That reset-on-reference-change was the "I added things and it didn't save" data loss.)
  const identity = knowledge ? `${knowledge.projectId}:${knowledge.version ?? 0}` : null;
  const [seed, setSeed] = useState(identity);
  if (identity !== seed) {
    setSeed(identity);
    setRules(knowledge?.rules ?? []);
    setNotes(knowledge?.notes ?? '');
    setDirty(false);
  }

  const change = (next) => {
    setRules(next);
    setDirty(true);
  };

  const save = async () => {
    await onSave({ ...knowledge, rules, notes });
    setDirty(false);
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        The AI reads this before every analysis. It belongs to <strong>this project only</strong> —
        another project can use the same abbreviations to mean something else.
      </p>

      <section>
        <header className="mb-2 flex items-center justify-between">
          <h4 className="text-sm font-semibold">Rules</h4>
          <button
            type="button"
            onClick={() =>
              change([...rules, { id: `rule-${Date.now()}`, kind: 'note', text: '', enabled: true }])
            }
            className="flex items-center gap-1 rounded-md border border-input px-2 py-1 text-xs hover:bg-accent"
          >
            <Plus className="h-3 w-3" />
            Add rule
          </button>
        </header>

        <ul className="space-y-1.5">
          {rules.map((rule, index) => {
            const Icon = KINDS.find((k) => k.value === rule.kind)?.icon ?? StickyNote;
            return (
              <li
                key={rule.id ?? index}
                className={`flex items-center gap-2 rounded-md border border-border p-2 ${
                  rule.enabled === false ? 'opacity-50' : ''
                }`}
              >
                <input
                  type="checkbox"
                  checked={rule.enabled !== false}
                  onChange={(e) => {
                    const next = [...rules];
                    next[index] = { ...rule, enabled: e.target.checked };
                    change(next);
                  }}
                  title={rule.enabled === false ? 'Disabled — turn it back on' : 'Enabled'}
                  className="h-3.5 w-3.5 flex-shrink-0"
                />

                <select
                  value={rule.kind}
                  onChange={(e) => {
                    const next = [...rules];
                    next[index] = { ...rule, kind: e.target.value };
                    change(next);
                  }}
                  title={KINDS.find((k) => k.value === rule.kind)?.hint}
                  className="w-24 flex-shrink-0 rounded border border-input bg-background px-1.5 py-1 text-xs"
                >
                  {KINDS.map((kind) => (
                    <option key={kind.value} value={kind.value}>
                      {kind.label}
                    </option>
                  ))}
                </select>

                <Icon className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />

                <input
                  value={rule.text}
                  onChange={(e) => {
                    const next = [...rules];
                    next[index] = { ...rule, text: e.target.value };
                    change(next);
                  }}
                  placeholder="e.g. Treat P as Parking"
                  className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
                />

                <button
                  type="button"
                  onClick={() => change(rules.filter((_, i) => i !== index))}
                  title="Delete rule"
                  className="flex-shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <label className="mb-1 block text-sm font-semibold">Notes</label>
        <textarea
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            setDirty(true);
          }}
          rows={3}
          placeholder="Anything else the AI should know about this project…"
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </section>

      <button
        type="button"
        onClick={save}
        disabled={!dirty || busy}
        className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
      >
        <Save className="h-4 w-4" />
        {dirty ? 'Save knowledge' : 'Saved'}
      </button>
    </div>
  );
}

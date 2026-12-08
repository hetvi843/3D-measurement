// ASC 3D Takeoff — AI Skills (Settings → AI Configuration → Skills). TASK 3.
//
// The client asked for "editable AI Skills": a way to teach the platform what THEIR drawings mean
// by "Balcony", "Garage", "Walkway", "Roof" or "Parking", without anyone training a model.
//
// So a skill is exactly what a person would write if you asked them to explain the term:
//
//     # Balcony
//     An outdoor slab attached to a unit, enclosed on at least one side by a balustrade.
//     Measure to the inside face of the balustrade. Do NOT include the walkway that serves it.
//
// That markdown is injected into the prompt before every analysis. Three consequences the UI is
// built to make obvious:
//
//   • IT IS NOT A MODEL. Nothing is trained, nothing is learned, nothing is opaque. A skill is
//     text you wrote, that you can read back, edit, disable and delete.
//   • IT IS PROVIDER-INDEPENDENT. The same markdown reaches Claude, OpenAI, Gemini or a local
//     model identically. Switching provider does not invalidate a single skill.
//   • DISABLING IS FREE. A disabled skill leaves the prompt entirely but keeps the writing, so
//     "is this definition helping?" is a checkbox, not a decision to delete work.

import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpenCheck,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Save,
  X,
  Info,
} from 'lucide-react';
import ConfirmDialog from '../ui/ConfirmDialog';
import { useToast } from '../../context/ToastContext';
import { aiSkillsApi } from '../../services/aiConfigService';
import { apiErrorMessage } from '../../utils/apiError';

// Offered on the empty state. These are STARTING POINTS the user edits, not built-in behaviour —
// nothing is created until they save one, and nothing here is applied implicitly.
const STARTERS = [
  {
    name: 'Balcony',
    summary: 'Outdoor slab attached to a unit',
    content:
      '# Balcony\n\n' +
      'An outdoor slab attached to a dwelling, enclosed on at least one side by a balustrade ' +
      'or parapet, and accessed from inside that dwelling.\n\n' +
      '**Measure** to the inside face of the balustrade.\n\n' +
      '**Do not include**\n' +
      '- The common walkway that serves the balcony\n' +
      '- Planter boxes built into the balustrade\n',
  },
  {
    name: 'Garage',
    summary: 'Enclosed vehicle space',
    content:
      '# Garage\n\n' +
      'An enclosed space for parking a vehicle, with a roller door or hinged door to the ' +
      'outside. Usually labelled GAR, GARAGE or SGL/DBL GARAGE.\n\n' +
      '**Measure** the internal floor area, wall face to wall face.\n\n' +
      '**Distinguish from Carport**, which is roofed but open on two or more sides.\n',
  },
  {
    name: 'Walkway',
    summary: 'Common circulation path',
    content:
      '# Walkway\n\n' +
      'A common circulation path serving more than one unit — an access balcony, breezeway or ' +
      'covered path. Not part of any single dwelling.\n\n' +
      '**Measure** the trafficable width, excluding balustrade thickness.\n',
  },
  {
    name: 'Parking',
    summary: 'Marked parking bay',
    content:
      '# Parking\n\n' +
      'A marked bay for a vehicle, open or under cover, numbered on the plan (P1, P2, CP 4…).\n\n' +
      '**Measure** each bay separately, to the centre of the dividing line.\n\n' +
      'Group all bays in one area as a single logical object.\n',
  },
  {
    name: 'Roof',
    summary: 'Roof planes and coverage',
    content:
      '# Roof\n\n' +
      'The covered area over the building, bounded by ridges, hips, valleys, gutters and ' +
      'parapets.\n\n' +
      '**Measure** the PLAN (projected) area of each roof plane. The slope allowance is applied ' +
      'separately by the measurement modifier — do not pre-multiply it here.\n',
  },
];

const emptyDraft = () => ({ name: '', summary: '', content: '' });

export default function AiSkillsPanel() {
  const toast = useToast();
  const [skills, setSkills] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // skill id, or 'new'
  const [draft, setDraft] = useState(emptyDraft());
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSkills(await aiSkillsApi.list());
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const startNew = (starter = null) => {
    setEditing('new');
    setDraft(starter ? { name: starter.name, summary: starter.summary, content: starter.content } : emptyDraft());
  };

  const startEdit = (skill) => {
    setEditing(skill.id);
    setDraft({ name: skill.name, summary: skill.summary ?? '', content: skill.content });
  };

  const cancel = () => {
    setEditing(null);
    setDraft(emptyDraft());
  };

  const save = async () => {
    setBusy(true);
    try {
      const body = { name: draft.name.trim(), summary: draft.summary.trim() || null, content: draft.content };
      if (editing === 'new') {
        await aiSkillsApi.create(body);
        toast.success(`Skill "${body.name}" created.`);
      } else {
        await aiSkillsApi.update(editing, body);
        toast.success(`Skill "${body.name}" saved.`);
      }
      cancel();
      await load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // Enable/disable is a single-field update, so it never risks the definition itself.
  const toggle = async (skill) => {
    try {
      const updated = await aiSkillsApi.update(skill.id, { enabled: !skill.enabled });
      setSkills((list) => list.map((s) => (s.id === skill.id ? updated : s)));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const remove = async (skill) => {
    setBusy(true);
    try {
      await aiSkillsApi.remove(skill.id);
      toast.success(`Skill "${skill.name}" deleted.`);
      setConfirmRemove(null);
      await load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const enabledCount = skills.filter((s) => s.enabled).length;
  const canSave = draft.name.trim().length > 0 && draft.content.trim().length > 0;

  return (
    <section className="rounded-lg border border-border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <BookOpenCheck className="h-4 w-4 text-primary" />
            AI Skills
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Markdown definitions of what your drawings mean. Enabled skills are read by the AI
            before every analysis — with any provider.
          </p>
        </div>
        {skills.length > 0 && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">
              {enabledCount} of {skills.length} active
            </span>
            <button
              type="button"
              onClick={() => startNew()}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              New skill
            </button>
          </div>
        )}
      </header>

      <div className="p-4">
        {loading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading skills…
          </div>
        ) : error ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </p>
        ) : (
          <>
            {/* The honest note about what this is and is not. The client explicitly did not want
                a custom model, and a user reading "Skills" could easily assume one. */}
            <p className="mb-4 flex items-start gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-xs leading-snug text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
              <span>
                A skill is text you write, not a trained model. It is added to the AI&rsquo;s
                instructions as extra context, so you can read exactly what the AI was told, and
                change it at any time. Skills work identically with Claude, OpenAI, Gemini and a
                local model.
              </span>
            </p>

            {editing && (
              <SkillEditor
                draft={draft}
                onChange={setDraft}
                onSave={save}
                onCancel={cancel}
                busy={busy}
                canSave={canSave}
                isNew={editing === 'new'}
              />
            )}

            {skills.length === 0 && !editing && (
              <div className="rounded-md border border-dashed border-border p-5 text-center">
                <h3 className="text-sm font-medium">No skills yet</h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                  Write a definition for anything the AI keeps getting wrong on your drawings.
                  Start from one of these and edit it, or write your own.
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {STARTERS.map((starter) => (
                    <button
                      key={starter.name}
                      type="button"
                      onClick={() => startNew(starter)}
                      className="rounded-md border border-input px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
                    >
                      + {starter.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => startNew()}
                    className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    Write my own
                  </button>
                </div>
              </div>
            )}

            <ul className="space-y-2">
              {skills.map((skill) => (
                <li
                  key={skill.id}
                  className={`rounded-md border p-3 ${
                    skill.enabled ? 'border-border bg-background' : 'border-dashed border-border bg-muted/30'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className={`text-sm font-medium ${skill.enabled ? '' : 'text-muted-foreground'}`}>
                          {skill.name}
                        </h3>
                        {!skill.enabled && (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                            Disabled
                          </span>
                        )}
                      </div>
                      {skill.summary && (
                        <p className="mt-0.5 text-xs text-muted-foreground">{skill.summary}</p>
                      )}
                      <pre className="mt-2 max-h-24 overflow-hidden whitespace-pre-wrap break-words rounded bg-muted/50 p-2 font-mono text-[11px] leading-snug text-muted-foreground">
                        {skill.content.slice(0, 400)}
                        {skill.content.length > 400 ? '…' : ''}
                      </pre>
                    </div>

                    <div className="flex items-center gap-1">
                      <label
                        className="mr-1 flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"
                        title={skill.enabled ? 'Stop sending this to the AI' : 'Send this to the AI'}
                      >
                        <input
                          type="checkbox"
                          checked={skill.enabled}
                          onChange={() => toggle(skill)}
                          className="h-3.5 w-3.5 cursor-pointer"
                        />
                        Active
                      </label>
                      <button
                        type="button"
                        onClick={() => startEdit(skill)}
                        title="Edit"
                        className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemove(skill)}
                        title="Delete"
                        className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(confirmRemove)}
        title={`Delete "${confirmRemove?.name ?? ''}"?`}
        message="The definition is removed permanently. Existing measurements and proposals are unaffected — a skill only ever influenced future analyses."
        confirmLabel="Delete skill"
        destructive
        busy={busy}
        onConfirm={() => remove(confirmRemove)}
        onCancel={() => setConfirmRemove(null)}
      />
    </section>
  );
}

function SkillEditor({ draft, onChange, onSave, onCancel, busy, canSave, isNew }) {
  const set = (patch) => onChange({ ...draft, ...patch });

  return (
    <div className="mb-4 space-y-3 rounded-md border border-primary/40 bg-primary/5 p-3">
      <h3 className="text-sm font-semibold">{isNew ? 'New skill' : 'Edit skill'}</h3>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">What it defines</span>
          <input
            type="text"
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="e.g. Balcony"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Summary (optional)</span>
          <input
            type="text"
            value={draft.summary}
            onChange={(e) => set({ summary: e.target.value })}
            placeholder="One line, for the list"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </label>
      </div>

      <label className="block">
        <span className="mb-1 block text-xs font-medium">
          Definition (Markdown) — this is exactly what the AI reads
        </span>
        <textarea
          value={draft.content}
          onChange={(e) => set({ content: e.target.value })}
          rows={12}
          placeholder={'# Balcony\n\nAn outdoor slab attached to a unit…\n\n**Measure** to the inside face of the balustrade.\n\n**Do not include** the common walkway that serves it.'}
          className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </label>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onSave}
          disabled={busy || !canSave}
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save skill
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md border border-input px-3 py-2 text-sm hover:bg-accent disabled:opacity-50"
        >
          <X className="h-4 w-4" />
          Cancel
        </button>
        {!canSave && (
          <span className="text-xs text-muted-foreground">A name and a definition are required.</span>
        )}
      </div>
    </div>
  );
}

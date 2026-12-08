// ASC 3D Takeoff — SCOUT: the Knowledge Base.
//
//     Knowledge Sources → SCOUT → Knowledge Repository → Takeoff → JANUS → Assessments →
//     Reserve Funds → Reports
//
// One repository, many readers. A manufacturer's manual uploaded here is available to Takeoff's
// classifier, to an assessment, and to a reserve-fund forecast that needs the stated service life
// of a roof membrane — without being copied into any of them.
//
// The screen is built around one distinction, and it is the honest one:
//
//   SEARCH / RETRIEVE   always works. It is Postgres full-text over the documents this company
//                       has ingested — no model, no API key, no per-query cost. It returns
//                       PASSAGES, each citing the document it came from, which a person can open
//                       and check.
//
//   ASK (synthesis)     needs a connected AI provider. With one, SCOUT writes an answer grounded
//                       in the retrieved passages and cites them. Without one, it returns the
//                       passages and says plainly that it cannot write the answer up. It does not
//                       compose an answer out of the model's own memory and present it as if it
//                       came from your documents.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Search,
  Sparkles,
  Upload,
  Plus,
  Trash2,
  FileText,
  AlertTriangle,
  Loader2,
  Database,
  Quote,
  Globe,
  RefreshCw,
} from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import { Field, TextInput, SelectInput } from '../components/ui/Field';
import LoadingState from '../components/ui/LoadingState';
import EmptyState from '../components/ui/EmptyState';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { hasRole } from '../utils/user';
import { knowledgeApi, fileToDataUrl } from '../services/knowledgeService';
import { apiErrorMessage } from '../utils/apiError';

// The source kinds the client asked for, in the order a user thinks about them.
const SOURCE_TYPES = [
  { value: 'MANUFACTURER_MANUAL', label: 'Manufacturer manual' },
  { value: 'PRODUCT_SPEC', label: 'Product specification' },
  { value: 'BUILDING_CODE', label: 'Building code' },
  { value: 'INSPECTION_REPORT', label: 'Inspection report' },
  { value: 'PREVIOUS_PROJECT', label: 'Previous project' },
  { value: 'ASSET_LIBRARY', label: 'Asset library' },
  { value: 'URL', label: 'Web page / URL' },
  { value: 'PDF', label: 'PDF' },
  { value: 'DOCUMENT', label: 'Document' },
  { value: 'NOTE', label: 'Note' },
];

const TYPE_LABEL = Object.fromEntries(SOURCE_TYPES.map((t) => [t.value, t.label]));

export default function Knowledge() {
  const toast = useToast();
  const { user } = useAuth();
  const canWrite = hasRole(user, ['COMPANY_ADMIN', 'INSPECTOR']);

  const [status, setStatus] = useState(null);
  const [sources, setSources] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState(null);

  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ name: '', type: 'MANUFACTURER_MANUAL', description: '' });
  const [uploadingTo, setUploadingTo] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const fileInput = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [statusData, sourceList, documentList] = await Promise.all([
        knowledgeApi.status(),
        knowledgeApi.listSources({ archived: showArchived }),
        knowledgeApi.listDocuments(),
      ]);
      setStatus(statusData);
      setSources(sourceList);
      setDocuments(documentList);
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [toast, showArchived]);

  useEffect(() => {
    load();
  }, [load]);

  const ask = async (event) => {
    event.preventDefault();
    if (question.trim().length < 3) return;
    setAsking(true);
    setResult(null);
    try {
      setResult(await knowledgeApi.ask({ question: question.trim() }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setAsking(false);
    }
  };

  const createSource = async (event) => {
    event.preventDefault();
    try {
      await knowledgeApi.createSource(draft);
      toast.success(`"${draft.name}" added. Upload a document into it to make it searchable.`);
      setDraft({ name: '', type: 'MANUFACTURER_MANUAL', description: '' });
      setCreating(false);
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  };

  const upload = async (sourceId, file) => {
    if (!file) return;
    setUploadingTo(sourceId);
    try {
      const doc = await knowledgeApi.ingest(sourceId, {
        title: file.name,
        content: await fileToDataUrl(file),
      });

      if (doc.status === 'FAILED') {
        // The document is stored, and it is visibly FAILED with its reason. It is not silently
        // indexed as empty — a document that contributes nothing to every search must never look
        // healthy in this list.
        toast.error(doc.statusError);
      } else {
        toast.success(`"${doc.title}" indexed — ${doc.chunks} passage(s) are now searchable.`);
      }
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setUploadingTo(null);
    }
  };

  // Typed knowledge — a pasted standard, a note, a rule. Goes through the SAME ingest path as an
  // uploaded file (it accepts `text`), so it is chunked, indexed and searchable exactly like a
  // document. This is what "add something and have it save" means for text you don't have a file
  // for. Returns true on success so the card can close its editor.
  const addText = async (sourceId, title, text) => {
    setUploadingTo(sourceId);
    try {
      const doc = await knowledgeApi.ingest(sourceId, { title, text });
      if (doc.status === 'FAILED') {
        toast.error(doc.statusError);
        return false;
      }
      toast.success(`"${doc.title}" saved — ${doc.chunks} passage(s) are now searchable.`);
      await load();
      return true;
    } catch (error) {
      toast.error(apiErrorMessage(error));
      return false;
    } finally {
      setUploadingTo(null);
    }
  };

  // A URL knowledge source — a regulation or spec page. The server fetches it (guarded against
  // internal addresses), reads the text out of the page, and indexes it exactly like an uploaded
  // document. Returns true on success so the card can close its editor.
  const addUrl = async (sourceId, title, url) => {
    setUploadingTo(sourceId);
    try {
      const doc = await knowledgeApi.ingest(sourceId, { title: title || url, url });
      if (doc.status === 'FAILED') {
        toast.error(doc.statusError);
        return false;
      }
      toast.success(`"${doc.title}" ingested — ${doc.chunks} passage(s) are now searchable.`);
      await load();
      return true;
    } catch (error) {
      toast.error(apiErrorMessage(error));
      return false;
    } finally {
      setUploadingTo(null);
    }
  };

  const archiveSource = async (source) => {
    try {
      await knowledgeApi.archiveSource(source.id);
      toast.success(`"${source.name}" archived — it is preserved and can be restored.`);
      setConfirmDelete(null);
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  };

  const restoreSource = async (source) => {
    try {
      await knowledgeApi.restoreSource(source.id);
      toast.success(`"${source.name}" restored.`);
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  };

  if (loading) return <LoadingState />;

  const synthesis = status?.synthesis;

  return (
    <div>
      <PageHeader
        title="Knowledge Base"
        description="SCOUT — the platform's shared intelligence. Manuals, specifications, building codes, inspection reports and past projects, ingested once and available to every module."
      />

      {/* --- Ask SCOUT ------------------------------------------------------ */}
      <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <form onSubmit={ask} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about a material, a code requirement, a service life…"
              className="w-full rounded-md border border-input bg-background py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <button
            type="submit"
            disabled={asking || question.trim().length < 3}
            className="flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Ask SCOUT
          </button>
        </form>

        {/* The capability line. Retrieval always works; a written answer needs a provider — and
            this says which of those you are getting BEFORE you ask, not after. */}
        <p className="mt-2 text-xs text-slate-500">
          {synthesis?.available ? (
            <>
              Answers are written by <strong>{synthesis.provider}</strong> ({synthesis.model}) and
              grounded only in your documents.
            </>
          ) : (
            <>
              No AI provider is connected, so SCOUT will return the passages that match — cited, from
              your own documents — but cannot write them up into an answer.{' '}
              {hasRole(user, ['COMPANY_ADMIN']) && (
                <Link to="/settings/ai" className="font-medium text-primary hover:underline">
                  Connect a provider
                </Link>
              )}
            </>
          )}
        </p>

        {result && <Answer result={result} />}
      </section>

      {/* --- Sources -------------------------------------------------------- */}
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Database className="h-4 w-4 text-slate-400" />
          Knowledge sources
          {status && (
            <span className="text-xs font-normal text-slate-500">
              {status.repository.documents} document(s) · {status.repository.chunks} passage(s)
            </span>
          )}
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
              showArchived ? 'border-primary/40 bg-primary/5 text-primary' : 'border-input hover:bg-slate-50'
            }`}
          >
            {showArchived ? 'Showing archived' : 'Show archived'}
          </button>
          {canWrite && !creating && !showArchived && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="flex items-center gap-1.5 rounded-md border border-input px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add source
            </button>
          )}
        </div>
      </div>

      {creating && (
        <form
          onSubmit={createSource}
          className="mb-4 grid grid-cols-1 gap-4 rounded-xl border border-primary/40 bg-primary/5 p-4 sm:grid-cols-3"
        >
          <Field label="Name" required>
            <TextInput
              autoFocus
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="e.g. Acme Roofing — Technical Manual"
            />
          </Field>
          <Field label="Type" required>
            <SelectInput value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
              {SOURCE_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Description" hint="What is in it, and when it applies.">
            <TextInput
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </Field>
          <div className="flex gap-2 sm:col-span-3">
            <button
              type="submit"
              disabled={!draft.name.trim()}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              Add
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded-md px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {sources.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={showArchived ? 'No archived sources' : 'No knowledge sources yet'}
          message={
            showArchived
              ? 'Nothing has been archived. Archived sources are preserved here and can be restored at any time.'
              : 'Add a manufacturer manual, a specification, a building code or an inspection report. Once ingested it is available to every module — Takeoff, Assessments, Reserve Funds — without being uploaded again.'
          }
        />
      ) : (
        <div className="space-y-3">
          {sources.map((source) => (
            <SourceCard
              key={source.id}
              source={source}
              documents={documents.filter((d) => d.sourceId === source.id)}
              canWrite={canWrite}
              uploading={uploadingTo === source.id}
              onUpload={(file) => upload(source.id, file)}
              onAddText={(title, text) => addText(source.id, title, text)}
              onAddUrl={(title, url) => addUrl(source.id, title, url)}
              onDelete={() => setConfirmDelete(source)}
              onRestore={() => restoreSource(source)}
              fileInput={fileInput}
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title={`Archive "${confirmDelete?.name ?? ''}"?`}
        message="It will be hidden from every module and no longer used in AI answers. Nothing is deleted — its documents and passages are preserved, and you can restore it at any time from “Show archived”."
        confirmLabel="Archive"
        onConfirm={() => archiveSource(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}

/** SCOUT's answer, and — always — the evidence it is made of. */
function Answer({ result }) {
  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      {result.answer ? (
        <div className="rounded-lg bg-slate-50 p-4">
          <p className="whitespace-pre-wrap text-sm text-slate-800">{result.answer}</p>
        </div>
      ) : (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <p>{result.synthesis.reason}</p>
        </div>
      )}

      {result.citations.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <Quote className="h-3.5 w-3.5" />
            From your documents
          </h3>
          <ul className="space-y-2">
            {result.citations.map((citation) => (
              <li key={citation.chunkId} className="rounded-md border border-slate-200 bg-white p-3">
                <div className="mb-1 flex items-center gap-2 text-xs">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-semibold text-slate-600">
                    [{citation.n}]
                  </span>
                  <span className="font-medium text-slate-800">{citation.documentTitle}</span>
                  <span className="text-slate-400">
                    {citation.sourceName} · {TYPE_LABEL[citation.sourceType] ?? citation.sourceType}
                  </span>
                </div>
                <p className="text-sm text-slate-600">{citation.excerpt}…</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SourceCard({ source, documents, canWrite, uploading, onUpload, onAddText, onAddUrl, onDelete, onRestore }) {
  const inputId = `upload-${source.id}`;
  const archived = Boolean(source.archived);
  const [textOpen, setTextOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteText, setNoteText] = useState('');
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlTitle, setUrlTitle] = useState('');
  const [url, setUrl] = useState('');

  const saveText = async (event) => {
    event.preventDefault();
    const ok = await onAddText(noteTitle.trim() || 'Note', noteText.trim());
    if (ok) {
      setNoteTitle('');
      setNoteText('');
      setTextOpen(false);
    }
  };

  const saveUrl = async (event) => {
    event.preventDefault();
    const ok = await onAddUrl(urlTitle.trim(), url.trim());
    if (ok) {
      setUrlTitle('');
      setUrl('');
      setUrlOpen(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">{source.name}</h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-600">
              {TYPE_LABEL[source.type] ?? source.type}
            </span>
            {/* COMPANY-wide vs PROJECT: the whole "shared intelligence" idea rests on this
                distinction, so it is stated rather than implied. */}
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                source.scope === 'COMPANY'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-blue-100 text-blue-700'
              }`}
              title={
                source.scope === 'COMPANY'
                  ? 'Available to every project in this workspace.'
                  : 'Scoped to one project.'
              }
            >
              {source.scope === 'COMPANY' ? 'Workspace-wide' : 'Project'}
            </span>
          </div>
          {source.description && <p className="mt-1 text-sm text-slate-500">{source.description}</p>}
          <p className="mt-1 text-xs text-slate-400">
            {source.documentCount} document(s) · {source.chunkCount} searchable passage(s)
          </p>
        </div>

        {canWrite && archived && (
          <button
            type="button"
            onClick={onRestore}
            className="flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/5 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Restore
          </button>
        )}

        {canWrite && !archived && (
          <div className="flex items-center gap-2">
            <label
              htmlFor={inputId}
              className="flex cursor-pointer items-center gap-1.5 rounded-md border border-input px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Add document
            </label>
            <input
              id={inputId}
              type="file"
              accept=".pdf,.txt,.md,.csv,.json"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                onUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => setTextOpen((open) => !open)}
              className="flex items-center gap-1.5 rounded-md border border-input px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileText className="h-3.5 w-3.5" />
              Add text
            </button>
            <button
              type="button"
              onClick={() => setUrlOpen((open) => !open)}
              className="flex items-center gap-1.5 rounded-md border border-input px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Globe className="h-3.5 w-3.5" />
              Add URL
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="rounded-md p-1.5 text-slate-400 hover:bg-amber-50 hover:text-amber-700"
              title="Archive this source (preserved, restorable)"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}
      </header>

      {canWrite && textOpen && (
        <form onSubmit={saveText} className="mt-3 space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <TextInput
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Title (e.g. Clause 3.1 — flashing)"
          />
          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            rows={4}
            placeholder="Paste or type the text to add to this source. It is chunked, indexed and searchable like any document."
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={uploading || noteText.trim().length < 3}
              className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Save text
            </button>
            <button
              type="button"
              onClick={() => setTextOpen(false)}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {canWrite && urlOpen && (
        <form onSubmit={saveUrl} className="mt-3 space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <TextInput
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.gov/building-code/part-3"
          />
          <TextInput
            value={urlTitle}
            onChange={(e) => setUrlTitle(e.target.value)}
            placeholder="Title (optional — defaults to the URL)"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={uploading || !/^https?:\/\/.+/i.test(url.trim())}
              className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
              Fetch &amp; save
            </button>
            <button
              type="button"
              onClick={() => setUrlOpen(false)}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              Cancel
            </button>
            <span className="text-[11px] text-slate-400">Public web pages only — the page's text is read and indexed.</span>
          </div>
        </form>
      )}

      {documents.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-start gap-2 text-sm">
              <FileText className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <span className="text-slate-700">{doc.title}</span>
                {doc.status === 'FAILED' && (
                  <p className="mt-0.5 flex items-start gap-1 text-xs text-red-600">
                    <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" />
                    {doc.statusError}
                  </p>
                )}
              </div>
              <span
                className={`flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                  doc.status === 'INDEXED'
                    ? 'bg-emerald-50 text-emerald-700'
                    : doc.status === 'FAILED'
                      ? 'bg-red-50 text-red-700'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {doc.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

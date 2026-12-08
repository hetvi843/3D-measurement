// ASC 3D Takeoff — Settings → AI Configuration.
//
// Where an administrator connects the AI provider their company's analyses will use.
//
// The rules this screen is built around, and why each one is visible in the UI rather than just
// in the code:
//
//   NOTHING IS PRESELECTED. Every provider starts empty and disconnected. The platform ships with
//   no vendor, no key, and no default — because a takeoff platform that quietly sends a client's
//   drawings to a vendor nobody chose is not a product, it is an incident.
//
//   A KEY IS WRITE-ONLY. It is encrypted on the server and never returned. The field shows
//   "•••• 1234" once saved: enough to recognise the key you set, impossible to read back. Saving
//   with the field left empty keeps the existing key, so changing the model does not mean
//   re-typing a secret you cannot see.
//
//   TEST CONNECTION IS A REAL CALL. The server asks the model to answer, with these credentials,
//   at this endpoint. A green tick means the model replied. It cannot mean anything else — which
//   is why it is worth having.
//
//   THE STATUS IS A FACT, NOT AN ASSUMPTION. "Connected" means someone tested it and it worked,
//   and the timestamp says when. Editing the configuration resets it to "Not tested": what was
//   proven to work was the OLD configuration.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  KeyRound,
  CheckCircle2,
  XCircle,
  CircleDashed,
  Loader2,
  Star,
  Trash2,
  ExternalLink,
  ShieldAlert,
  Server,
} from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import { Field, TextInput } from '../components/ui/Field';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import AiSkillsPanel from '../components/ai/AiSkillsPanel';
import { useToast } from '../context/ToastContext';
import { aiConfigApi } from '../services/aiConfigService';
import { apiErrorMessage } from '../utils/apiError';

// Which extra inputs a provider needs. Driven entirely by the server's catalog (`fields`), so a
// new provider appears here with no change to this file.
const FIELD_META = {
  apiKey: { label: 'API key', type: 'password', placeholder: 'sk-…', secret: true },
  model: { label: 'Model', placeholder: 'e.g. gpt-4o' },
  baseUrl: { label: 'Base URL', placeholder: 'https://…' },
  organization: { label: 'Organization (optional)', placeholder: 'org-…' },
  endpoint: { label: 'Azure endpoint', placeholder: 'https://<resource>.openai.azure.com' },
  deployment: { label: 'Deployment name', placeholder: 'my-gpt-4o-deployment' },
  apiVersion: { label: 'API version', placeholder: '2024-10-21' },
};

export default function AiConfig() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const [editing, setEditing] = useState(null); // provider id
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(null); // 'save' | 'test' | 'default' | 'remove'
  const [testResult, setTestResult] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(null);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await aiConfigApi.list();
      setState({ loading: false, error: null, data });
    } catch (error) {
      setState({ loading: false, error: apiErrorMessage(error), data: null });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const providers = state.data?.providers ?? [];
  const connected = useMemo(() => providers.filter((p) => p.hasApiKey || p.configured), [providers]);

  const openEditor = (provider) => {
    setEditing(provider.provider);
    setTestResult(null);
    setDraft({
      // The key is deliberately NOT prefilled — it cannot be: the server does not send it. An
      // empty field means "keep the one you have".
      apiKey: '',
      model: provider.model ?? '',
      baseUrl: provider.baseUrl ?? provider.defaultBaseUrl ?? '',
      organization: provider.organization ?? '',
      endpoint: provider.endpoint ?? '',
      deployment: provider.deployment ?? '',
      apiVersion: provider.apiVersion ?? '',
      temperature: provider.temperature ?? '',
      maxTokens: provider.maxTokens ?? '',
    });
  };

  const save = async (provider, { makeDefault = false } = {}) => {
    setBusy('save');
    try {
      await aiConfigApi.save(provider.provider, {
        ...clean(draft),
        isDefault: makeDefault || provider.isDefault,
      });
      toast.success(`${provider.label} saved.`);
      setEditing(null);
      setTestResult(null);
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const test = async (provider) => {
    setBusy('test');
    setTestResult(null);
    try {
      // Whatever is in the form right now — including a key that has not been saved yet, which is
      // the point: find out it is wrong BEFORE committing it.
      const result = await aiConfigApi.test(provider.provider, clean(draft, { testOnly: true }));
      setTestResult(result);
      if (result.ok) toast.success(result.message);
      else toast.error(result.message);
      await load(); // the status badge is now a recorded fact
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const makeDefault = async (provider) => {
    setBusy('default');
    try {
      const result = await aiConfigApi.setDefault(provider.provider);
      if (result.warning) toast.error(result.warning);
      else toast.success(`${provider.label} is now the default provider.`);
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (provider) => {
    setBusy('remove');
    try {
      await aiConfigApi.remove(provider.provider);
      toast.success(`${provider.label} disconnected. Its API key has been destroyed.`);
      setConfirmRemove(null);
      setEditing(null);
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  if (state.loading) return <LoadingState />;
  if (state.error) return <ErrorState message={state.error} onRetry={load} />;

  return (
    <div>
      <PageHeader
        title="AI Configuration"
        description="Connect the AI provider this workspace uses to analyse blueprints and answer knowledge questions."
      />

      {/* The server cannot encrypt secrets. Say so BEFORE the administrator types a key into a
          form that is going to refuse it. */}
      {state.data.secretsAvailable === false && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4">
          <ShieldAlert className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-500" />
          <div className="text-sm">
            <p className="font-medium text-red-900">This server cannot store API keys yet.</p>
            <p className="mt-1 text-red-700">
              It has no encryption secret, so a key could only be stored in plaintext — which it
              will not do. Set <code className="rounded bg-red-100 px-1">AI_CONFIG_ENCRYPTION_KEY</code>{' '}
              (32 bytes: <code className="rounded bg-red-100 px-1">openssl rand -base64 32</code>) and
              restart the server.
            </p>
          </div>
        </div>
      )}

      {connected.length === 0 && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <Sparkles className="mt-0.5 h-5 w-5 flex-shrink-0 text-slate-400" />
          <div className="text-sm">
            <p className="font-medium text-slate-900">No AI provider is connected.</p>
            <p className="mt-1 text-slate-600">
              AI Assist, and SCOUT&rsquo;s written answers, are unavailable until one is. Blueprint
              geometry, OCR, legend detection and knowledge search all keep working without a
              provider — they are not AI, and they are not billed.
            </p>
          </div>
        </div>
      )}

      <div className="space-y-4">
        {providers.map((provider) => (
          <ProviderCard
            key={provider.provider}
            provider={provider}
            editing={editing === provider.provider}
            draft={draft}
            setDraft={setDraft}
            busy={busy}
            testResult={editing === provider.provider ? testResult : null}
            onEdit={() => openEditor(provider)}
            onCancel={() => {
              setEditing(null);
              setTestResult(null);
            }}
            onSave={(opts) => save(provider, opts)}
            onTest={() => test(provider)}
            onMakeDefault={() => makeDefault(provider)}
            onRemove={() => setConfirmRemove(provider)}
          />
        ))}
      </div>

      {/* TASK 3 — AI Skills. Deliberately on THIS screen and below the providers: a skill shapes
          how the connected provider reads a drawing, so it belongs with the provider settings —
          and deliberately independent of which provider is connected, because it works with all
          of them and survives switching between them. */}
      <div className="mt-8">
        <AiSkillsPanel />
      </div>

      <ConfirmDialog
        open={Boolean(confirmRemove)}
        title={`Disconnect ${confirmRemove?.label ?? ''}?`}
        message="Its stored API key will be destroyed. Analyses will stop using it immediately. This cannot be undone — you would need to enter the key again."
        confirmLabel="Disconnect"
        destructive
        onConfirm={() => remove(confirmRemove)}
        onCancel={() => setConfirmRemove(null)}
      />
    </div>
  );
}

function ProviderCard({
  provider,
  editing,
  draft,
  setDraft,
  busy,
  testResult,
  onEdit,
  onCancel,
  onSave,
  onTest,
  onMakeDefault,
  onRemove,
}) {
  const set = (name) => (event) => setDraft((d) => ({ ...d, [name]: event.target.value }));

  return (
    <section
      className={`rounded-xl border bg-white p-5 shadow-sm transition-colors ${
        provider.isDefault ? 'border-primary/50 ring-1 ring-primary/20' : 'border-slate-200'
      }`}
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
            {provider.provider === 'local' ? <Server className="h-5 w-5" /> : <Sparkles className="h-5 w-5" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">{provider.label}</h2>
              {provider.isDefault && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-primary">
                  Default
                </span>
              )}
              <StatusPill provider={provider} />
            </div>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">{provider.description}</p>

            {/* An environment variable is configuring this provider behind the administrator's
                back. That is not hidden — it is the difference between "nothing is set" and
                "something is set, just not by you". */}
            {provider.environment && (
              <p className="mt-1 text-xs text-amber-700">
                A server environment variable also configures this provider
                {provider.environment.model ? ` (model: ${provider.environment.model})` : ''}. A
                configuration saved here overrides it.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {provider.hasApiKey && !provider.isDefault && (
            <button
              type="button"
              onClick={onMakeDefault}
              disabled={Boolean(busy)}
              className="flex items-center gap-1.5 rounded-md border border-input px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <Star className="h-3.5 w-3.5" />
              Make default
            </button>
          )}
          {!editing && (
            <button
              type="button"
              onClick={onEdit}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              {provider.hasApiKey || provider.configured ? 'Edit' : 'Connect'}
            </button>
          )}
        </div>
      </header>

      {/* The saved configuration, at a glance — a key you cannot read, and a model you can. */}
      {!editing && (provider.hasApiKey || provider.model) && (
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-slate-100 pt-4 text-xs sm:grid-cols-4">
          {provider.hasApiKey && (
            <Detail label="API key">
              <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                <KeyRound className="h-3 w-3 text-slate-400" />
                ••••&nbsp;{provider.apiKeyLast4}
              </span>
            </Detail>
          )}
          {provider.model && <Detail label="Model">{provider.model}</Detail>}
          {provider.deployment && <Detail label="Deployment">{provider.deployment}</Detail>}
          {provider.temperature != null && <Detail label="Temperature">{provider.temperature}</Detail>}
          {provider.maxTokens != null && <Detail label="Max tokens">{provider.maxTokens}</Detail>}
          {provider.lastTestedAt && (
            <Detail label="Last tested">{new Date(provider.lastTestedAt).toLocaleString()}</Detail>
          )}
        </dl>
      )}

      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ makeDefault: !provider.isDefault && !provider.hasApiKey });
          }}
          className="mt-4 space-y-4 border-t border-slate-100 pt-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {provider.fields.map((name) => {
              const meta = FIELD_META[name] ?? { label: name };
              const required = provider.requires.includes(name);
              return (
                <Field
                  key={name}
                  label={meta.label}
                  required={required && !(name === 'apiKey' && provider.hasApiKey)}
                  hint={
                    name === 'apiKey' && provider.hasApiKey
                      ? 'A key is already stored. Leave this empty to keep it.'
                      : name === 'model'
                        ? provider.defaultModel
                          ? `Leave empty to use ${provider.defaultModel}.`
                          : undefined
                        : undefined
                  }
                >
                  <TextInput
                    type={meta.type ?? 'text'}
                    value={draft[name] ?? ''}
                    onChange={set(name)}
                    placeholder={
                      name === 'apiKey' && provider.hasApiKey
                        ? `•••• ${provider.apiKeyLast4}`
                        : meta.placeholder
                    }
                    autoComplete="off"
                    // A password manager offering to save the company's OpenAI key into someone's
                    // personal vault is not a feature.
                    data-lpignore="true"
                  />
                </Field>
              );
            })}

            <Field label="Temperature" hint="0 = deterministic. Blueprint analysis should stay at 0.">
              <TextInput
                type="number"
                min="0"
                max="2"
                step="0.1"
                value={draft.temperature ?? ''}
                onChange={set('temperature')}
                placeholder="0"
              />
            </Field>

            <Field label="Max tokens" hint="The ceiling on one answer. Leave empty for the default.">
              <TextInput
                type="number"
                min="1"
                value={draft.maxTokens ?? ''}
                onChange={set('maxTokens')}
                placeholder="8000"
              />
            </Field>
          </div>

          {testResult && (
            <div
              className={`flex items-start gap-2 rounded-md border p-3 text-sm ${
                testResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
              )}
              <p>{testResult.message}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={Boolean(busy)}
              className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />}
              Save
            </button>

            <button
              type="button"
              onClick={onTest}
              disabled={Boolean(busy)}
              title="Ask the provider to answer, right now, with these settings."
              className="flex items-center gap-1.5 rounded-md border border-input px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Test connection
            </button>

            <button
              type="button"
              onClick={onCancel}
              className="rounded-md px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>

            {provider.docsUrl && (
              <a
                href={provider.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="ml-auto flex items-center gap-1 text-xs text-slate-500 hover:text-primary"
              >
                Where do I get a key?
                <ExternalLink className="h-3 w-3" />
              </a>
            )}

            {provider.hasApiKey && (
              <button
                type="button"
                onClick={onRemove}
                disabled={Boolean(busy)}
                className="flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
                Disconnect
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

/**
 * Provider Status. Three states, and the distinction between the last two is the whole point:
 *
 *   Connected     someone tested it and the model answered. A fact, with a timestamp.
 *   Not tested    it has credentials, but nobody has proven they work. NOT the same as connected.
 *   Failed        it was tested and the vendor said no. The reason is on the card.
 */
function StatusPill({ provider }) {
  if (!provider.hasApiKey && !provider.configured) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
        <CircleDashed className="h-3 w-3" />
        Not connected
      </span>
    );
  }
  if (provider.status === 'OK') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-700"
        title={provider.statusMessage ?? undefined}
      >
        <CheckCircle2 className="h-3 w-3" />
        Connected{provider.latencyMs ? ` · ${provider.latencyMs}ms` : ''}
      </span>
    );
  }
  if (provider.status === 'ERROR') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-red-700"
        title={provider.statusMessage ?? undefined}
      >
        <XCircle className="h-3 w-3" />
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700">
      <CircleDashed className="h-3 w-3" />
      Not tested
    </span>
  );
}

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-slate-700">{children}</dd>
    </div>
  );
}

/**
 * Only send what the administrator actually filled in.
 *
 * An empty API key means "keep the stored one" — sending `apiKey: ''` would be indistinguishable
 * from "clear it", and would silently destroy a working configuration the moment someone edited
 * the model. So it is dropped here rather than being sent as an empty string.
 */
function clean(draft, { testOnly = false } = {}) {
  const out = {};
  for (const [key, value] of Object.entries(draft)) {
    if (value === '' || value === null || value === undefined) continue;
    out[key] = value;
  }
  if (testOnly) {
    // The test endpoint takes credentials only — not temperature, not token limits.
    const { temperature, maxTokens, organization, apiVersion, ...credentials } = out;
    void temperature;
    void maxTokens;
    void organization;
    void apiVersion;
    return credentials;
  }
  return out;
}

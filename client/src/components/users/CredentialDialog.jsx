// ASC 3D Takeoff — one-time credential dialog.
//
// Shows a generated temporary password (or a "reset link sent" note) exactly once, right
// after a create/reset action. The password is never fetched again, so this is the admin's
// single chance to copy and hand it over. Dependency-free modal matching ConfirmDialog.

import React, { useEffect, useState } from 'react';
import { KeyRound, Copy, Check, Mail } from 'lucide-react';

function CopyField({ label, value }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — the value is still visible to select manually */
    }
  };
  return (
    <div>
      <span className="mb-1 block text-xs font-medium text-slate-500">{label}</span>
      <div className="flex items-center gap-2">
        <code className="flex-1 truncate rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-800">
          {value}
        </code>
        <button
          type="button"
          onClick={copy}
          className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          title={`Copy ${label.toLowerCase()}`}
          aria-label={`Copy ${label.toLowerCase()}`}
        >
          {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

export default function CredentialDialog({
  open,
  title = 'Temporary password',
  email,
  password,
  linkSent = false,
  onClose,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-slate-900/50" onClick={() => onClose?.()} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            {linkSent ? <Mail className="h-5 w-5" /> : <KeyRound className="h-5 w-5" />}
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {linkSent
                ? 'A password-reset link has been issued. In this environment the link is written to the server log until email delivery is configured.'
                : 'Share this with the user securely. It won’t be shown again — they’ll be asked to change it after signing in.'}
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-3">
          {email && <CopyField label="Email" value={email} />}
          {password && <CopyField label="Temporary password" value={password} />}
        </div>

        <div className="mt-6 flex items-center justify-end">
          <button
            type="button"
            onClick={() => onClose?.()}
            className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

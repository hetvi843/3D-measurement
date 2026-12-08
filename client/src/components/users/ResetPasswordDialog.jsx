// ASC 3D Takeoff — reset-password dialog for an existing user.
//
// Lets an admin choose HOW a user's password is reset — generate a temporary password
// (shown once) or send a reset link — then calls the API. Reuses the shared usersApi
// (which delegates to the backend's existing PasswordResetService for the link path, so no
// reset logic is duplicated). On success it hands the result to CredentialDialog.

import React, { useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { usersApi } from '../../services/resources';
import { useToast } from '../../context/ToastContext';
import { fullName } from '../../utils/user';
import CredentialDialog from './CredentialDialog';

// Mirror of the server newPasswordSchema policy so we can validate before submitting.
function passwordPolicyError(pw) {
  if (!pw || pw.length < 8) return 'At least 8 characters';
  if (!/[a-z]/.test(pw)) return 'Add a lowercase letter';
  if (!/[A-Z]/.test(pw)) return 'Add an uppercase letter';
  if (!/[0-9]/.test(pw)) return 'Add a number';
  return null;
}

export default function ResetPasswordDialog({ open, user, onClose }) {
  const toast = useToast();
  const [mode, setMode] = useState('temporary');
  const [manualPassword, setManualPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { password?, linkSent? }

  if (!open) return null;

  // After a successful reset we swap the chooser for the credential result.
  if (result) {
    return (
      <CredentialDialog
        open
        title="Password reset"
        email={user?.email}
        password={result.password}
        linkSent={result.linkSent}
        onClose={() => {
          setResult(null);
          setMode('temporary');
          setManualPassword('');
          onClose?.();
        }}
      />
    );
  }

  const manualError = mode === 'manual' ? passwordPolicyError(manualPassword) : null;
  const canSubmit = mode !== 'manual' || !manualError;

  const submit = async () => {
    if (busy || !canSubmit) return;
    setBusy(true);
    try {
      const res = await usersApi.resetPassword(user.id, mode, mode === 'manual' ? manualPassword : null);
      if (mode === 'temporary') {
        setResult({ password: res.temporaryPassword });
      } else if (mode === 'manual') {
        setResult({ password: manualPassword });
      } else {
        setResult({ linkSent: true });
      }
      toast.success('Password reset');
    } catch (err) {
      toast.error(err?.response?.data?.error?.message || 'Could not reset the password');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-slate-900/50" onClick={() => !busy && onClose?.()} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Reset password"
        className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <KeyRound className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">Reset password</h2>
            <p className="mt-1 text-sm text-slate-500">
              Reset the password for{' '}
              <span className="font-medium text-slate-700">{fullName(user)}</span>. This signs
              the user out of all active sessions.
            </p>
          </div>
        </div>

        <fieldset className="mt-5 space-y-2" disabled={busy}>
          {[
            { value: 'temporary', label: 'Generate a temporary password', hint: 'Shown once for you to share.' },
            { value: 'manual', label: 'Set a password manually', hint: 'You choose the password to hand over.' },
            { value: 'link', label: 'Send a password-reset link', hint: 'Emailed when SMTP is configured; the user sets their own.' },
          ].map((opt) => (
            <label
              key={opt.value}
              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${
                mode === opt.value ? 'border-primary bg-primary/5' : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="reset-mode"
                value={opt.value}
                checked={mode === opt.value}
                onChange={() => setMode(opt.value)}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium text-slate-800">{opt.label}</span>
                <span className="block text-xs text-slate-500">{opt.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {mode === 'manual' && (
          <div className="mt-3">
            <label className="mb-1.5 block text-sm font-medium text-slate-700">New password</label>
            <input
              type="text"
              value={manualPassword}
              onChange={(e) => setManualPassword(e.target.value)}
              disabled={busy}
              autoComplete="new-password"
              placeholder="Type the password to set"
              className={`w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 ${
                manualError ? 'border-red-400 focus:ring-red-300' : 'border-input focus:ring-ring'
              }`}
            />
            <p className={`mt-1 text-xs ${manualError ? 'text-red-600' : 'text-slate-400'}`}>
              {manualError || 'Min 8 chars with an uppercase, a lowercase and a number.'}
            </p>
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => onClose?.()}
            disabled={busy}
            className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy || !canSubmit}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Reset password
          </button>
        </div>
      </div>
    </div>
  );
}

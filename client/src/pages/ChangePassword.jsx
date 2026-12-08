// ASC 3D Takeoff — Change Password (Settings → Security). Authenticated self-service.
//
// Renders inside the management shell. Validates the current + new (+ confirm) password
// client-side (mirroring the backend policy), POSTs /auth/change-password, and — because the
// backend revokes every session on success — signs the user out and redirects to login with
// a success notice. Reuses the shared Field primitives and the password strength checklist.

import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, Check, X, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import { Field } from '../components/ui/Field';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { authService } from '../services/authService';
import { changePasswordSchema, passwordRules, fieldErrors } from '../validators/auth';

function PasswordInput({ id, value, onChange, show, onToggle, error, autoComplete, autoFocus }) {
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        placeholder="••••••••"
        aria-invalid={Boolean(error)}
        className={`w-full rounded-md border bg-background px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 ${
          error ? 'border-red-300 focus:ring-red-400' : 'border-input focus:ring-ring'
        }`}
      />
      <button
        type="button"
        onClick={onToggle}
        aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600"
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

export default function ChangePassword() {
  const navigate = useNavigate();
  const toast = useToast();
  const { logout } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setErrors({});

    const parsed = changePasswordSchema.safeParse({ currentPassword, newPassword, confirmPassword });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }

    setSubmitting(true);
    try {
      await authService.changePassword(currentPassword, newPassword);
      toast.success('Password changed — please sign in again');
      // The server revoked all sessions; sign out locally and return to login.
      await logout();
      navigate('/login', { replace: true });
    } catch (err) {
      const status = err?.response?.status;
      const apiMessage = err?.response?.data?.error?.message;
      if (status === 401) {
        setErrors({ currentPassword: apiMessage || 'Your current password is incorrect' });
      } else if (status === 400) {
        setFormError(apiMessage || 'Please choose a stronger password.');
      } else if (err?.response) {
        setFormError(apiMessage || 'Something went wrong. Please try again.');
      } else {
        setFormError('Cannot reach the server. Check your connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl">
      <Link
        to="/settings"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to settings
      </Link>

      <PageHeader
        title="Change Password"
        description="Update the password you use to sign in. You'll be signed out of all devices."
      />

      {formError && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="space-y-4">
            <Field label="Current password" htmlFor="currentPassword" required error={errors.currentPassword}>
              <PasswordInput
                id="currentPassword"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                show={showCurrent}
                onToggle={() => setShowCurrent((s) => !s)}
                error={errors.currentPassword}
                autoComplete="current-password"
                autoFocus
              />
            </Field>

            <Field label="New password" htmlFor="newPassword" required error={errors.newPassword}>
              <PasswordInput
                id="newPassword"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                show={showNew}
                onToggle={() => setShowNew((s) => !s)}
                error={errors.newPassword}
                autoComplete="new-password"
              />
              <ul className="mt-3 space-y-1.5">
                {passwordRules.map((rule) => {
                  const ok = rule.test(newPassword);
                  return (
                    <li
                      key={rule.label}
                      className={`flex items-center gap-2 text-xs ${ok ? 'text-emerald-600' : 'text-slate-400'}`}
                    >
                      {ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                      {rule.label}
                    </li>
                  );
                })}
              </ul>
            </Field>

            <Field label="Confirm new password" htmlFor="confirmPassword" required error={errors.confirmPassword}>
              <PasswordInput
                id="confirmPassword"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                show={showNew}
                onToggle={() => setShowNew((s) => !s)}
                error={errors.confirmPassword}
                autoComplete="new-password"
              />
            </Field>
          </div>
        </section>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-5">
          <Link
            to="/settings"
            className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting || !currentPassword || !newPassword || !confirmPassword}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {submitting ? 'Changing…' : 'Change password'}
          </button>
        </div>
      </form>
    </div>
  );
}

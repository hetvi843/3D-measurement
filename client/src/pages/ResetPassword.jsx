// ASC 3D Takeoff — reset-password screen.
//
// Public route at /reset-password?token=<raw>. On load it verifies the token via
// /auth/verify-reset-token and shows one of three states: a spinner while checking, an
// "invalid/expired link" notice, or the new-password form. On success it confirms and
// redirects to /login (the backend has already revoked every session for the account).

import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Boxes,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Check,
  X,
  Eye,
  EyeOff,
  ArrowLeft,
} from 'lucide-react';
import { authService } from '../services/authService';
import { resetPasswordSchema, passwordRules, fieldErrors } from '../validators/auth';

const REDIRECT_SECONDS = 4;

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';

  // 'checking' | 'invalid' | 'form' | 'done'
  const [phase, setPhase] = useState('checking');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Verify the token once on mount.
  useEffect(() => {
    let active = true;
    if (!token) {
      setPhase('invalid');
      return;
    }
    authService
      .verifyResetToken(token)
      .then((valid) => active && setPhase(valid ? 'form' : 'invalid'))
      .catch(() => active && setPhase('invalid'));
    return () => {
      active = false;
    };
  }, [token]);

  // After a successful reset, count down then bounce to login.
  useEffect(() => {
    if (phase !== 'done') return undefined;
    const timer = setTimeout(() => navigate('/login', { replace: true }), REDIRECT_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [phase, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setErrors({});

    const parsed = resetPasswordSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }

    setSubmitting(true);
    try {
      await authService.resetPassword(token, parsed.data.password);
      setPhase('done');
    } catch (err) {
      const status = err?.response?.status;
      const apiMessage = err?.response?.data?.error?.message;
      if (status === 401) {
        // The token went bad between load and submit (expired / used / reused).
        setPhase('invalid');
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
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-12">
      <div className="w-full max-w-md">
        {/* Brand */}
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Boxes className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900">
            ASC 3D Takeoff
          </h1>
          <p className="text-sm text-slate-500">Building Assessment Platform</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {phase === 'checking' && (
            <div className="flex flex-col items-center py-6 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
              <p className="mt-3 text-sm text-slate-500">Validating your reset link…</p>
            </div>
          )}

          {phase === 'invalid' && (
            <div className="text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
                <AlertCircle className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-slate-900">
                This link is invalid or has expired
              </h2>
              <p className="mt-2 text-sm text-slate-500">
                Password reset links expire after 30 minutes and can only be used once.
                Please request a new one.
              </p>
              <Link
                to="/forgot-password"
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
              >
                Request a new link
              </Link>
            </div>
          )}

          {phase === 'done' && (
            <div className="text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-slate-900">
                Password reset
              </h2>
              <p className="mt-2 text-sm text-slate-500">
                Your password has been updated and you've been signed out everywhere.
                Redirecting you to sign in…
              </p>
              <Link
                to="/login"
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
              >
                Go to sign in
              </Link>
            </div>
          )}

          {phase === 'form' && (
            <>
              <h2 className="text-lg font-semibold text-slate-900">Set a new password</h2>
              <p className="mt-1 text-sm text-slate-500">
                Choose a strong password you don't use anywhere else.
              </p>

              {formError && (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <form className="mt-6 space-y-5" onSubmit={handleSubmit} noValidate>
                <div>
                  <label
                    htmlFor="password"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    New password
                  </label>
                  <div className="relative">
                    <input
                      id="password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      aria-invalid={Boolean(errors.password)}
                      className="w-full rounded-md border border-input bg-background px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  {errors.password && (
                    <p className="mt-1.5 text-sm text-red-600">{errors.password}</p>
                  )}

                  {/* Live strength checklist */}
                  <ul className="mt-3 space-y-1.5">
                    {passwordRules.map((rule) => {
                      const ok = rule.test(password);
                      return (
                        <li
                          key={rule.label}
                          className={`flex items-center gap-2 text-xs ${
                            ok ? 'text-emerald-600' : 'text-slate-400'
                          }`}
                        >
                          {ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                          {rule.label}
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div>
                  <label
                    htmlFor="confirmPassword"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Confirm password
                  </label>
                  <input
                    id="confirmPassword"
                    name="confirmPassword"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    aria-invalid={Boolean(errors.confirmPassword)}
                    className="w-full rounded-md border border-input bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  {errors.confirmPassword && (
                    <p className="mt-1.5 text-sm text-red-600">{errors.confirmPassword}</p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting || !password || !confirmPassword}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting ? 'Resetting…' : 'Reset password'}
                </button>
              </form>

              <Link
                to="/login"
                className="mt-6 inline-flex items-center justify-center gap-2 text-sm font-medium text-primary hover:underline"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to sign in
              </Link>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-slate-400">
          © {new Date().getFullYear()} ASC Creative Technologies
        </p>
      </div>
    </div>
  );
}

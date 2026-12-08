// ASC 3D Takeoff — User create/edit workflow.
//
// One component serves both /settings/users/new (create) and /settings/users/:id/edit
// (edit), keyed off the :id route param. Mirrors the backend DTO for instant validation,
// then POSTs/PUTs, surfaces server validation/conflict errors on the right fields, and on
// create shows the generated temporary password (or reset-link notice) exactly once.

import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, Building2 } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import { Field, TextInput, SelectInput } from '../components/ui/Field';
import CredentialDialog from '../components/users/CredentialDialog';
import { useApiResource } from '../hooks/useApiResource';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { usersApi, companiesApi } from '../services/resources';
import {
  ROLE_LABELS,
  STATUS_OPTIONS,
  PASSWORD_MODES,
  assignableRoles,
  needsCompanyPicker,
  emptyUserForm,
  userToForm,
  userToCreatePayload,
  userToUpdatePayload,
  validateUserForm,
  mapServerErrors,
} from '../utils/userForm';

const KNOWN_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'role', 'companyId', 'isActive'];

export default function UserForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();
  const { user: actor } = useAuth();
  const isSuper = actor?.role === 'SUPER_ADMIN';

  const existing = useApiResource(
    () => (isEdit ? usersApi.get(id) : Promise.resolve(null)),
    [id]
  );
  // Super admins choose the target company; ordinary admins are pinned to their own.
  const companies = useApiResource(
    () => (isSuper ? companiesApi.list() : Promise.resolve([])),
    [isSuper]
  );

  const [form, setForm] = useState(emptyUserForm(actor));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeded, setSeeded] = useState(!isEdit);
  const [credential, setCredential] = useState(null); // { email, password?, linkSent? }

  useEffect(() => {
    if (isEdit && existing.data && !seeded) {
      setForm(userToForm(existing.data));
      setSeeded(true);
    }
  }, [isEdit, existing.data, seeded]);

  // When a SUPER_ADMIN must pick a company and exactly ONE exists, auto-select it so they
  // don't have to. Only fills a blank selection — never overrides an explicit/edited choice.
  const companyList = companies.data || [];
  useEffect(() => {
    if (!isSuper) return;
    if (companyList.length === 1 && !form.companyId) {
      setForm((f) => ({ ...f, companyId: companyList[0].id }));
    }
  }, [isSuper, companyList, form.companyId]);

  const setField = (name) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const roles = assignableRoles(actor);
  const showCompany = needsCompanyPicker(actor, form.role);
  // A super admin is trying to place a user in a company, but none exist yet → guide them to
  // create one rather than letting them submit an unfillable form (no silent failure).
  const noCompaniesAvailable =
    showCompany && !companies.loading && !companies.error && companyList.length === 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const clientErrors = validateUserForm(form, { isEdit, actor });
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setErrors({});
    try {
      if (isEdit) {
        const payload = userToUpdatePayload(form, actor);
        await usersApi.update(id, payload);
        toast.success('User updated');
        navigate(`/settings/users/${id}`);
      } else {
        const payload = userToCreatePayload(form, actor);
        const res = await usersApi.create(payload); // { data, temporaryPassword? , invited? }
        toast.success('User created');
        if (res.temporaryPassword) {
          setCredential({ email: res.data.email, password: res.temporaryPassword });
        } else if (res.invited) {
          setCredential({ email: res.data.email, linkSent: true });
        } else {
          navigate('/settings/users');
        }
      }
    } catch (err) {
      const { fieldErrors, formError: fe } = mapServerErrors(err, KNOWN_FIELDS);
      setErrors(fieldErrors);
      setFormError(fe || 'Could not save the user. Please review the form and try again.');
      toast.error(fe || 'Could not save the user');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelTo = isEdit ? `/settings/users/${id}` : '/settings/users';

  if (isEdit && existing.loading && !seeded) {
    return (
      <div>
        <PageHeader title="Edit User" />
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <LoadingState label="Loading user…" />
        </div>
      </div>
    );
  }
  if (isEdit && existing.error) {
    return (
      <div>
        <PageHeader title="Edit User" />
        <ErrorState error={existing.error} onRetry={existing.reload} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Link
        to={cancelTo}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        {isEdit ? 'Back to user' : 'Back to users'}
      </Link>

      <PageHeader
        title={isEdit ? 'Edit User' : 'New User'}
        description={
          isEdit
            ? 'Update this user’s details, role and status.'
            : 'Invite a new person to this workspace.'
        }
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
        <FormSection title="Profile">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="First name" htmlFor="firstName" required error={errors.firstName}>
              <TextInput
                id="firstName"
                value={form.firstName}
                onChange={setField('firstName')}
                error={errors.firstName}
                maxLength={100}
                placeholder="e.g. Jordan"
              />
            </Field>
            <Field label="Last name" htmlFor="lastName" required error={errors.lastName}>
              <TextInput
                id="lastName"
                value={form.lastName}
                onChange={setField('lastName')}
                error={errors.lastName}
                maxLength={100}
                placeholder="e.g. Rivera"
              />
            </Field>
            <Field
              label="Email"
              htmlFor="email"
              required={!isEdit}
              error={errors.email}
              hint={isEdit ? 'Email can’t be changed after creation.' : undefined}
            >
              <TextInput
                id="email"
                type="email"
                value={form.email}
                onChange={setField('email')}
                error={errors.email}
                maxLength={255}
                placeholder="name@company.com"
                disabled={isEdit}
                className={isEdit ? 'cursor-not-allowed bg-slate-50 text-slate-500' : ''}
              />
            </Field>
            <Field label="Phone" htmlFor="phone" error={errors.phone} hint="Optional">
              <TextInput
                id="phone"
                value={form.phone}
                onChange={setField('phone')}
                error={errors.phone}
                maxLength={40}
                placeholder="+1 555 123 4567"
              />
            </Field>
          </div>
        </FormSection>

        <FormSection title="Access">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Role" htmlFor="role" required error={errors.role}>
              <SelectInput id="role" value={form.role} onChange={setField('role')} error={errors.role}>
                {roles.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </SelectInput>
            </Field>

            {showCompany && !noCompaniesAvailable && (
              <Field
                label="Company"
                htmlFor="companyId"
                required
                error={errors.companyId}
                hint={
                  companies.loading
                    ? 'Loading companies…'
                    : companyList.length === 1
                      ? 'Only one company exists — it has been selected for you.'
                      : undefined
                }
              >
                <SelectInput
                  id="companyId"
                  value={form.companyId}
                  onChange={setField('companyId')}
                  error={errors.companyId}
                  disabled={companies.loading}
                >
                  <option value="">
                    {companies.loading ? 'Loading companies…' : 'Select a company…'}
                  </option>
                  {companyList.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </SelectInput>
              </Field>
            )}

            {noCompaniesAvailable && (
              <div className="sm:col-span-2">
                <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                  <Building2 className="mt-0.5 h-5 w-5 flex-shrink-0" />
                  <div>
                    <p className="font-medium">No companies yet</p>
                    <p className="mt-0.5 text-amber-700">
                      A user with this role must belong to a company, but none exist. Create a
                      company first, then come back to add users to it.
                    </p>
                    <Link
                      to="/settings/companies/new"
                      className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      Create a company
                    </Link>
                  </div>
                </div>
              </div>
            )}

            <Field label="Status" htmlFor="status">
              <SelectInput id="status" value={form.status} onChange={setField('status')}>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </SelectInput>
            </Field>
          </div>
        </FormSection>

        {!isEdit && (
          <FormSection title="Password">
            <fieldset className="space-y-2">
              {PASSWORD_MODES.map((m) => (
                <label
                  key={m.value}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm ${
                    form.passwordMode === m.value
                      ? 'border-primary bg-primary/5'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="passwordMode"
                    value={m.value}
                    checked={form.passwordMode === m.value}
                    onChange={setField('passwordMode')}
                  />
                  <span className="font-medium text-slate-800">{m.label}</span>
                </label>
              ))}
            </fieldset>
            <p className="mt-2 text-xs text-slate-400">
              A generated password is shown once after creation. The reset-link path reuses the
              existing password-reset flow.
            </p>
          </FormSection>
        )}

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-5">
          <Link
            to={cancelTo}
            className="inline-flex items-center rounded-md border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting || noCompaniesAvailable}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create user'}
          </button>
        </div>
      </form>

      <CredentialDialog
        open={Boolean(credential)}
        title={credential?.linkSent ? 'Reset link issued' : 'Temporary password'}
        email={credential?.email}
        password={credential?.password}
        linkSent={credential?.linkSent}
        onClose={() => {
          setCredential(null);
          navigate('/settings/users');
        }}
      />
    </div>
  );
}

function FormSection({ title, children }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="mb-4 text-sm font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

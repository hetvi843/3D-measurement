// ASC 3D Takeoff — form field primitives.
//
// Shared label/input/error layout so every form matches the design system. `Field` wraps
// a labelled control; `TextInput`/`SelectInput` are the styled controls. Error state adds
// a red ring + message.

import React from 'react';

const base =
  'w-full rounded-md border bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2';
const ok = 'border-input focus:ring-ring';
const bad = 'border-red-300 focus:ring-red-400';

export function Field({ label, htmlFor, required, error, hint, children }) {
  return (
    <div>
      {label && (
        <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-slate-700">
          {label}
          {required && <span className="ml-0.5 text-red-500">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p className="mt-1 text-xs text-red-600">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

export function TextInput({ error, className = '', ...props }) {
  return <input className={`${base} ${error ? bad : ok} ${className}`} {...props} />;
}

export function SelectInput({ error, className = '', children, ...props }) {
  return (
    <select className={`${base} ${error ? bad : ok} ${className}`} {...props}>
      {children}
    </select>
  );
}

export default Field;

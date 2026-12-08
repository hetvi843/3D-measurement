// ASC 3D Takeoff — calibration entry dialog.
//
// Replaces the old browser prompt() + fragile feet/inches regex that mis-read plain
// millimetre input as feet (the root cause of "impossible" area values). The user draws a
// line of known length, then types the real-world distance and picks its unit explicitly.
// The value is normalized to millimetres via the shared units util, so the resulting
// mm/pixel scale — and every area derived from it — is correct regardless of unit.

import React, { useEffect, useRef, useState } from 'react';
import { Ruler, X, AlertTriangle, Check } from 'lucide-react';
import { LENGTH_UNITS, fromMM, DEFAULT_UNIT, parseLengthToMM } from '../../utils/units';

export default function CalibrationDialog({ open, pixelDistance, defaultUnit = DEFAULT_UNIT, onConfirm, onCancel }) {
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState(defaultUnit);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setValue('');
      setUnit(defaultUnit || DEFAULT_UNIT);
      // Focus the field once the dialog paints.
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open, defaultUnit]);

  if (!open) return null;

  // Parse the free-form entry (accepts 3' 9", 3ft 9in, 3.75 ft, 45 in, 3.5 m, 3500 mm, …).
  // The unit dropdown is only the default for a bare number; explicit units in the text win.
  const touched = value.trim().length > 0;
  const parsed = parseLengthToMM(value, unit);
  const valid = parsed.valid;
  const mm = valid ? parsed.mm : 0;

  // Live preview: the implied scale, and a realism check. For typical building blueprints a
  // sane scale sits roughly between 0.05 mm/px and 500 mm/px — outside that the entry is
  // probably wrong (wrong unit, or the line was drawn on the wrong feature).
  const mmPerPixel = valid && pixelDistance ? mm / pixelDistance : 0;
  const unrealistic = valid && mmPerPixel > 0 && (mmPerPixel < 0.05 || mmPerPixel > 500);
  const impliedMetres = mm ? fromMM(mm, 'm') : 0;
  const impliedFeet = mm ? fromMM(mm, 'ft') : 0;

  const submit = (e) => {
    e.preventDefault();
    if (!valid) return;
    onConfirm(mm, unit);
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onCancel} />
      <form
        onSubmit={submit}
        className="relative w-full max-w-md rounded-xl border border-border bg-card p-6 text-card-foreground shadow-xl"
      >
        <button
          type="button"
          onClick={onCancel}
          className="absolute right-4 top-4 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
          aria-label="Cancel"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Ruler className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-foreground">Set scale</h2>
            <p className="text-xs text-muted-foreground">Enter the real-world length of the line you drew.</p>
          </div>
        </div>

        <div className="mt-5 flex gap-2">
          <div className="flex-1">
            <label className="mb-1.5 block text-sm font-medium text-foreground">Real-world length</label>
            <input
              ref={inputRef}
              type="text"
              inputMode="text"
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={`e.g. 3' 9"  ·  3.75 ft  ·  3.5 m`}
              aria-invalid={touched && !valid}
              className={`w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 ${
                touched && !valid
                  ? 'border-red-400 focus:ring-red-300'
                  : 'border-input focus:ring-ring'
              }`}
            />
          </div>
          <div className="w-32">
            <label className="mb-1.5 block text-sm font-medium text-foreground">Default unit</label>
            <select
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {LENGTH_UNITS.map((u) => (
                <option key={u.value} value={u.value}>
                  {u.short}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="mt-1.5 text-[11px] text-muted-foreground">
          Accepts feet/inches (3&apos; 9&quot;, 3ft 9in), decimals (3.75 ft), or metric (3.5 m, 3500 mm).
          A number with no unit uses the default unit.
        </p>

        {/* Validation error */}
        {touched && !valid && (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
            <span>{parsed.error || 'Enter a valid length.'}</span>
          </div>
        )}

        {/* Live parsed value + scale preview */}
        {valid && (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-900/20">
            <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
            <span>
              Parsed as <span className="font-semibold">{impliedMetres.toFixed(3)} m</span> (
              {impliedFeet.toFixed(2)} ft)
              {pixelDistance ? (
                <>
                  {' '}
                  across the drawn line ({pixelDistance.toFixed(0)} px).
                </>
              ) : null}
            </span>
          </div>
        )}

        {unrealistic && (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
            <span>
              This scale looks unusual for a blueprint. Double-check the value and unit, or that the line
              was drawn on the intended dimension. You can still continue.
            </span>
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center rounded-md border border-border bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!valid}
            className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            Set scale
          </button>
        </div>
      </form>
    </div>
  );
}

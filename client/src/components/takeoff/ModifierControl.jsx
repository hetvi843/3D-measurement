// ASC 3D Takeoff — the measurement modifier control (Tasks 6 + 7).
//
// ONE control, used in two places, because there is one modifier system:
//
//   MeasurementSummary  the workspace default for the active measurement type
//   Inspector           the override for a single measurement
//
// It edits the shape defined in utils/measurementModifier.js and nothing else. It performs no
// arithmetic of its own beyond the preview line — the multiplier and the adjusted value both
// come from the shared module, so what the user sees here is exactly what the export prints.

import React from 'react';
import { SlidersHorizontal } from 'lucide-react';
import {
  describeModifier,
  modifierMultiplier,
  normalizeModifier,
} from '../../utils/measurementModifier';

/**
 * @param {object}   props
 * @param {object}   props.value        the modifier being edited (may be null/undefined)
 * @param {Function} props.onChange     (patch) => void — merged into the modifier
 * @param {string}   [props.title]
 * @param {string}   [props.hint]       why this modifier exists / where it came from
 * @param {number}   [props.previewRaw] a raw figure to show adjusted, in display units
 * @param {string}   [props.previewUnit]
 * @param {string}   [props.inheritedFrom] description of what applies when this is switched off
 */
export default function ModifierControl({
  value,
  onChange,
  title = 'Modifier',
  hint = null,
  previewRaw = null,
  previewUnit = '',
  inheritedFrom = null,
  compact = false,
}) {
  const modifier = normalizeModifier(value);
  const multiplier = modifierMultiplier(modifier);
  const enabled = modifier.enabled;

  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className={`flex items-center gap-2 font-medium ${compact ? 'text-xs' : 'text-sm'}`}>
          <SlidersHorizontal className="h-4 w-4 flex-shrink-0" />
          {title}
        </h4>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onChange({ enabled: e.target.checked })}
            className="h-3.5 w-3.5 cursor-pointer"
          />
          Apply
        </label>
      </div>

      {hint && <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p>}

      {enabled ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Factor</span>
              <input
                type="number"
                min={0}
                step={0.01}
                value={modifier.factor}
                onChange={(e) => onChange({ factor: e.target.value === '' ? 1 : parseFloat(e.target.value) })}
                className="w-full rounded border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Waste %</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={modifier.wastePercent}
                onChange={(e) =>
                  onChange({ wastePercent: e.target.value === '' ? 0 : parseFloat(e.target.value) })
                }
                className="w-full rounded border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Label</span>
            <input
              type="text"
              value={modifier.label}
              onChange={(e) => onChange({ label: e.target.value })}
              placeholder="e.g. Slope, Waste allowance"
              className="w-full rounded border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </label>

          {/* The arithmetic, shown. A modifier the user cannot verify is a modifier they cannot
              defend to a client, so the raw figure, the multiplier and the result are all here. */}
          <div className="rounded border border-border bg-background/70 px-2 py-1.5 text-xs">
            {previewRaw != null ? (
              <span className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  {fmt(previewRaw)} {previewUnit} × {round(multiplier)}
                </span>
                <strong className="tabular-nums">
                  {fmt(previewRaw * multiplier)} {previewUnit}
                </strong>
              </span>
            ) : (
              <span className="text-muted-foreground">
                Adjusted = raw × <strong className="text-foreground">{round(multiplier)}</strong> (
                {describeModifier(modifier)})
              </span>
            )}
          </div>
        </>
      ) : (
        <p className="text-[11px] leading-snug text-muted-foreground">
          {inheritedFrom || 'No adjustment — exported figures are the raw measured values.'}
        </p>
      )}
    </div>
  );
}

const fmt = (v) => (Number(v) || 0).toFixed(2);
const round = (v) => Math.round(v * 10000) / 10000;

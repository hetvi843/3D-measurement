// ASC 3D Takeoff — measurement mode selector.
//
// The platform is a Building Assessment measurement tool, not only a tile calculator. This
// selector lets the user pick WHAT they are measuring; the workspace then shows the relevant
// controls (see MeasurementCanvas): Area/Volume show a generic measurement summary, Length
// shows the length-only summary, Tile keeps the full tile settings panel exactly as before,
// and Paint/Roofing are placeholders.

import React from 'react';
import { Square, Spline, Box, Grid3X3, Paintbrush, Layers } from 'lucide-react';
import { AREA_UNITS } from '../../utils/units';

// Length is a measurement type in its own right, not a tool tucked inside Area: a wall run is
// a different question from a floor plate, and it now selects like any other type. Picking one
// is what switches the toolbar, the summary and the Inspector — the engine behind it is
// unchanged and shared.
export const MEASUREMENT_MODES = [
  { value: 'area', label: 'Area', icon: Square },
  { value: 'length', label: 'Length', icon: Spline },
  { value: 'volume', label: 'Volume', icon: Box },
  { value: 'tile', label: 'Tile', icon: Grid3X3 },
  { value: 'paint', label: 'Paint', icon: Paintbrush },
  { value: 'roofing', label: 'Roofing', icon: Layers },
];

// Which DRAW tools a measurement type puts on the toolbar. The toolbar renders from this and
// the mode switch resets the active tool by it, so the two can never disagree — a tool can't
// stay armed after the toolbar stops offering it (and quietly keep drawing on the next click).
//
// Only draw tools are gated. Select/move/calibrate/blueprint-area are not measurement tools;
// they belong to every mode. Anything unlisted (the elevation view's wall tools) is unaffected.
const MODE_TOOLS = {
  // A length measurement is an open path — the one draw tool Length mode needs.
  line: (mode) => mode === 'length',
  // Tile keeps its dedicated tools, exactly as before.
  tilemarker: (mode) => mode === 'tile',
  tilepolygon: (mode) => mode === 'tile',
  // The area tools. Absent from Length mode, where they'd measure the wrong quantity: an
  // exclusion subtracts from a net AREA, and a path encloses none.
  rectangle: (mode) => mode !== 'length',
  polygon: (mode) => mode !== 'length',
  exclusion: (mode) => mode !== 'length',
  product: (mode) => mode !== 'length',
  paint: (mode) => mode !== 'length',
};

export function toolFitsMode(tool, mode) {
  const fits = MODE_TOOLS[tool];
  return fits ? fits(mode) : true;
}

export default function MeasurementModeSelector({ mode, onChange, areaUnit = 'm2', onAreaUnitChange }) {
  return (
    <div className="p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">Measurement Type</h3>
        {onAreaUnitChange && (
          <div className="inline-flex shrink-0 overflow-hidden rounded-md border border-border" title="Display units">
            {AREA_UNITS.map((au) => (
              <button
                key={au.value}
                type="button"
                onClick={() => onAreaUnitChange(au.value)}
                className={`px-2 py-1 text-xs font-medium transition-colors ${
                  areaUnit === au.value
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                }`}
              >
                {au.short}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Six modes tile evenly as 3 + 3, so both rows fill the width edge to edge. (The
          previous five needed a six-column track with spans to avoid a ragged hole in the
          second row; adding Length makes the count even, so the plain grid does it.) */}
      <div className="grid grid-cols-3 gap-1.5">
        {MEASUREMENT_MODES.map((m) => {
          const Icon = m.icon;
          const active = mode === m.value;
          return (
            <button
              key={m.value}
              type="button"
              onClick={() => onChange(m.value)}
              title={m.label}
              aria-pressed={active}
              className={`relative flex flex-col items-center gap-1 rounded-md border px-2 py-2 text-xs font-medium transition-colors ${
                active
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {m.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

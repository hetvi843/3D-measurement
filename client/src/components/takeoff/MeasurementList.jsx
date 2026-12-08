// ASC 3D Takeoff — categorised measurement list (right sidebar, Priorities 2/3/4).
//
// Lists every boundary measurement on the active view as a named, colour-coded entity grouped
// by category with per-category subtotals — the same grouping the Export screen uses, so the
// sidebar and the export always agree. Clicking a row selects that measurement on the canvas.

import React, { useMemo } from 'react';
import { Layers } from 'lucide-react';
import { buildDetailedExport } from '../../utils/measurementExport';
import { formatArea, formatDistance } from '../../utils/units';

export default function MeasurementList({
  measurements = [],
  calibrationData = null,
  roomName = '',
  mode = 'area',
  volumeHeight = 0,
  areaUnit = 'm2',
  selectedId = null,
  onSelect,
}) {
  const { groups, grandTotal } = useMemo(() => {
    const room = {
      name: roomName,
      calibration: { floor: calibrationData },
      measurements: { floor: measurements },
    };
    return buildDetailedExport([room], {
      is3D: mode === 'volume',
      defaultHeight: Number(volumeHeight) || 0,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measurements, calibrationData, roomName, mode, volumeHeight]);

  // A length measurement has no area to report — showing it as "0.00 m²" would read as a
  // broken area rather than a wall run. Its figure is its total length.
  const figureOf = (d) =>
    d.isLine ? formatDistance(d.totalLength, areaUnit) : formatArea(d.area, areaUnit);

  // A group's subtotal follows the same rule: an all-length group (e.g. Exterior Wall) totals
  // in metres. A group holding both kinds keeps its area subtotal and lists the length beside
  // it — the two are different quantities and must never be added together.
  const subtotalOf = (g) => {
    const areaPart = formatArea(g.subtotal.area, areaUnit);
    const lengthPart = formatDistance(g.subtotal.lineLength, areaUnit);
    if (!g.subtotal.lineCount) return areaPart;
    if (g.subtotal.lineCount === g.subtotal.count) return lengthPart;
    return `${areaPart} · ${lengthPart}`;
  };

  if (grandTotal.count === 0) {
    return (
      <div className="p-4">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
          <Layers className="h-4 w-4" />
          Measurements
        </h3>
        <p className="text-xs text-muted-foreground">
          No measurements yet. Draw a boundary to add one, then name and categorise it.
        </p>
      </div>
    );
  }

  return (
    <div className="p-4">
      <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-foreground">
        <span className="flex items-center gap-2">
          <Layers className="h-4 w-4" />
          Measurements
        </span>
        <span className="text-xs font-normal text-muted-foreground">{grandTotal.count}</span>
      </h3>

      <div className="space-y-4">
        {groups.map((g) => (
          <div key={g.elementId}>
            <div className="mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <span
                  className="inline-block h-3 w-3 rounded-sm border border-black/10"
                  style={{ backgroundColor: g.color }}
                />
                {g.elementName}
              </span>
              <span className="text-xs font-medium text-slate-500">{subtotalOf(g)}</span>
            </div>
            <ul className="space-y-1">
              {g.items.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => onSelect?.(d.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                      selectedId === d.id ? 'bg-accent ring-1 ring-ring' : 'hover:bg-accent/60'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="inline-block h-2.5 w-2.5 flex-shrink-0 rounded-full"
                        style={{ backgroundColor: d.color }}
                      />
                      <span className="truncate">{d.name}</span>
                    </span>
                    <span className="flex-shrink-0 font-medium text-foreground">
                      {d.calibrated ? figureOf(d) : '—'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-border pt-2 text-sm">
        <span className="font-semibold text-foreground">Grand Total</span>
        <span className="font-bold text-slate-900">{formatArea(grandTotal.area, areaUnit)}</span>
      </div>
      {/* Total traced length, on its own line — a separate quantity from area, and only shown
          once a length measurement exists so the Area workflow is unchanged without one. */}
      {grandTotal.lineCount > 0 && (
        <div className="mt-1 flex items-center justify-between text-sm">
          <span className="font-semibold text-foreground">Total Length</span>
          <span className="font-bold text-slate-900">
            {formatDistance(grandTotal.lineLength, areaUnit)}
          </span>
        </div>
      )}
    </div>
  );
}

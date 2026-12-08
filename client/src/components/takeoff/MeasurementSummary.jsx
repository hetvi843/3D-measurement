// ASC 3D Takeoff — generic measurement summary + mode calculators.
//
// Shown in the right sidebar for every non-Tile measurement mode. It replaces the tile panel
// with figures that make sense for a building assessment and completes the Area / Volume /
// Paint / Roofing workflows:
//   • Area    — gross / excluded / net area + perimeter
//   • Volume  — net area × height, with CSV export
//   • Paint   — wall area (perimeter × height) + ceiling, minus door/window deductions,
//               converted to litres via coverage × coats
//   • Roofing — plan area × pitch multiplier + waste allowance
// Tile mode keeps its own TileSettingsPanel untouched.

import React from 'react';
import { Ruler, Download } from 'lucide-react';
import ModifierControl from './ModifierControl';
import {
  formatArea,
  formatDistance,
  formatVolume,
  convertArea,
  convertDistance,
  getAreaUnit,
} from '../../utils/units';

function Row({ label, value, strong, accent }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className={strong ? 'font-semibold text-foreground' : 'text-muted-foreground'}>{label}</span>
      <span
        className={`text-right ${strong ? 'font-bold' : 'font-medium'} ${
          accent === 'blue'
            ? 'text-blue-600'
            : accent === 'green'
              ? 'text-green-600'
              : accent === 'red'
                ? 'text-red-600'
                : // Length's colour, matching the paths on the canvas.
                  accent === 'orange'
                  ? 'text-orange-600'
                  : 'text-slate-900'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function NumberField({ label, value, onChange, step = 1, min = 0 }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-foreground">{label}</label>
      <input
        type="number"
        min={min}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
        className="w-full rounded border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
      />
    </div>
  );
}

function downloadCSV(filename, rows) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function MeasurementSummary({
  mode,
  calibrated,
  stats,
  volumeHeight,
  onVolumeHeightChange,
  paintSettings,
  onPaintChange,
  roofingSettings,
  onRoofingChange,
  // The workspace modifier for the active measurement type (Tasks 6/7).
  modifier = null,
  onModifierChange = null,
  projectName = 'takeoff',
  areaUnit = 'm2',
}) {
  const {
    projectArea = 0,
    excludedArea = 0,
    netArea = 0,
    perimeter = 0,
    selectedArea = null,
    selectedPerimeter = null,
    selectedIsLine = false,
    lineLength = 0,
    lineCount = 0,
    spaceCount = 0,
    measuredSpaces = 0,
  } = stats || {};
  const u = getAreaUnit(areaUnit);
  const isLengthMode = mode === 'length';

  const title =
    mode === 'volume'
      ? 'Volume Summary'
      : mode === 'length'
        ? 'Length Summary'
        : mode === 'paint'
          ? 'Paint Summary'
          : mode === 'roofing'
            ? 'Roofing Summary'
            : 'Area Summary';

  return (
    <div className="p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
        <Ruler className="h-4 w-4" />
        {title}
      </h3>

      {!calibrated && (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
          Calibrate the scale to see measured {isLengthMode ? 'lengths' : 'areas'}.
        </div>
      )}

      {/* Length mode reports the quantity it measures and nothing else — a net-area breakdown
          against a set of wall runs is noise. Same stats object, same figures the Area panel
          already showed against `lineCount`; only which of them lead is different. */}
      {isLengthMode ? (
        <div className="space-y-2">
          <div className="rounded-md border border-orange-200 bg-orange-50 p-2 dark:border-orange-900/50 dark:bg-orange-950/30">
            <Row label="Total Length" value={formatDistance(lineLength, areaUnit)} strong accent="orange" />
          </div>
          <Row label="Paths" value={lineCount} />
          {selectedIsLine && selectedPerimeter != null && (
            <div className="mt-2 rounded-md border border-border bg-muted/40 p-2">
              <Row label="Selected Length" value={formatDistance(selectedPerimeter, areaUnit)} strong />
            </div>
          )}
          {lineCount === 0 && (
            <p className="pt-1 text-xs text-muted-foreground">
              No length measurements yet. Pick the Length tool, click each corner of the run, then
              double-click (or press Enter) to finish.
            </p>
          )}
        </div>
      ) : (
        /* Shared area block (all other modes benefit from the net-area breakdown) */
        <div className="space-y-2">
          <Row label="Project Area" value={formatArea(projectArea, areaUnit)} accent="blue" />
          {excludedArea > 0 && (
            <Row label="Excluded Area" value={`− ${formatArea(excludedArea, areaUnit)}`} accent="red" />
          )}
          <div className="border-t border-border pt-2">
            <Row label="Net Area" value={formatArea(netArea, areaUnit)} strong accent="green" />
          </div>
          <Row label="Perimeter" value={formatDistance(perimeter, areaUnit)} />
          {/* Traced wall runs — a distinct quantity from the ring perimeters above, and only
              shown once one exists, so the Area panel is unchanged for projects without any. */}
          {lineCount > 0 && (
            <Row label="Measured Length" value={formatDistance(lineLength, areaUnit)} accent="blue" />
          )}

          <div className="mt-2 grid grid-cols-2 gap-2 border-t border-border pt-2 text-sm">
            <div>
              <span className="text-muted-foreground">Spaces</span>
              <div className="font-semibold">{spaceCount}</div>
            </div>
            <div>
              <span className="text-muted-foreground">Measured</span>
              <div className="font-semibold">{measuredSpaces}</div>
            </div>
          </div>

          {/* The selected measurement, reported in the quantity it actually carries: a space by
              its area, a wall run by its total length. */}
          {selectedIsLine
            ? selectedPerimeter != null && (
                <div className="mt-2 rounded-md border border-blue-200 bg-blue-50 p-2 dark:border-blue-900/50 dark:bg-blue-950/30">
                  <Row
                    label="Selected Length"
                    value={formatDistance(selectedPerimeter, areaUnit)}
                    accent="blue"
                  />
                </div>
              )
            : selectedArea != null && (
                <div className="mt-2 rounded-md border border-blue-200 bg-blue-50 p-2 dark:border-blue-900/50 dark:bg-blue-950/30">
                  <Row label="Selected Space" value={formatArea(selectedArea, areaUnit)} accent="blue" />
                </div>
              )}
        </div>
      )}

      {/* Volume ---------------------------------------------------------- */}
      {mode === 'volume' && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <NumberField label="Height (m)" value={volumeHeight} onChange={onVolumeHeightChange} step={0.1} />
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2 dark:border-emerald-900/50 dark:bg-emerald-950/30">
            <Row label="Volume" value={formatVolume(netArea * (Number(volumeHeight) || 0), areaUnit)} strong accent="green" />
          </div>
          <p className="text-xs text-muted-foreground">Volume = Net Area × Height</p>
          <button
            onClick={() =>
              downloadCSV(`${projectName}-volume.csv`, [
                ['Metric', 'Value', 'Unit'],
                ['Net Area', convertArea(netArea, areaUnit).toFixed(2), u.short],
                ['Height', convertDistance(Number(volumeHeight) || 0, areaUnit).toFixed(2), u.linearShort],
                ['Volume', (convertArea(netArea, areaUnit) * convertDistance(Number(volumeHeight) || 0, areaUnit)).toFixed(2), areaUnit === 'ft2' ? 'ft³' : 'm³'],
              ])
            }
            className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent"
          >
            <Download className="h-3.5 w-3.5" />
            Export volume (CSV)
          </button>
        </div>
      )}

      {/* Paint ----------------------------------------------------------- */}
      {mode === 'paint' && paintSettings && (
        <PaintPanel
          netArea={netArea}
          perimeter={perimeter}
          height={Number(volumeHeight) || 0}
          settings={paintSettings}
          onChange={onPaintChange}
          projectName={projectName}
          areaUnit={areaUnit}
        />
      )}

      {/* Roofing --------------------------------------------------------- */}
      {mode === 'roofing' && roofingSettings && (
        <RoofingPanel
          netArea={netArea}
          settings={roofingSettings}
          onChange={onRoofingChange}
          projectName={projectName}
          areaUnit={areaUnit}
        />
      )}

      {/* TASK 6/7 — the shared modifier for this measurement type. One control, six modes: the
          same factor + waste allowance that Tile and Roofing already had, now available to
          Area, Length, Volume and Paint too. It adjusts NOTHING in place; every figure above
          stays the raw measured value, and the adjusted one travels alongside it into export. */}
      {modifier && onModifierChange && (
        <div className="mt-3 border-t border-border pt-3">
          <ModifierControl
            value={modifier}
            onChange={onModifierChange}
            title={`${MODE_TITLE[mode] || 'Measurement'} modifier`}
            hint="Applies to every measurement of this type, unless one overrides it in the Inspector."
            previewRaw={isLengthMode ? convertDistance(lineLength, areaUnit) : convertArea(netArea, areaUnit)}
            previewUnit={isLengthMode ? u.linearShort : u.short}
            inheritedFrom={inheritedNote(mode)}
            compact
          />
        </div>
      )}
    </div>
  );
}

const MODE_TITLE = {
  area: 'Area',
  length: 'Length',
  volume: 'Volume',
  tile: 'Tile',
  paint: 'Paint',
  roofing: 'Roofing',
};

// What applies when the workspace modifier is switched OFF. For Roofing and Tile that is not
// "nothing" — it is the pitch/waste those modes already carry, which is exactly why this control
// does not duplicate them.
function inheritedNote(mode) {
  if (mode === 'roofing') return 'Off — the roofing pitch multiplier and waste % above still apply.';
  if (mode === 'tile') return 'Off — the tile waste % on the Tile panel still applies.';
  return 'No adjustment — exported figures are the raw measured values.';
}

function PaintPanel({ netArea, perimeter, height, settings, onChange, projectName, areaUnit = 'm2' }) {
  const u = getAreaUnit(areaUnit);
  const wallArea = perimeter * (height || 0);
  const ceilingArea = settings.includeCeiling ? netArea : 0;
  const deductions = settings.doors * settings.doorArea + settings.windows * settings.windowArea;
  const paintable = Math.max(0, wallArea + ceilingArea - deductions);
  const litres = settings.coveragePerLitre > 0 ? (paintable * settings.coats) / settings.coveragePerLitre : 0;

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <p className="text-xs font-semibold text-foreground">Paint parameters</p>
      <p className="text-xs text-muted-foreground">
        Wall area uses perimeter × height ({convertDistance(perimeter, areaUnit).toFixed(1)} {u.linearShort} ×{' '}
        {convertDistance(height, areaUnit).toFixed(2)} {u.linearShort}). Set the wall height in the field
        above the summary if needed.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Coats" value={settings.coats} onChange={(v) => onChange({ coats: v })} step={1} min={1} />
        <NumberField
          label="Coverage m²/L"
          value={settings.coveragePerLitre}
          onChange={(v) => onChange({ coveragePerLitre: v })}
          step={0.5}
        />
        <NumberField label="Doors" value={settings.doors} onChange={(v) => onChange({ doors: v })} />
        <NumberField label="Door m² ea" value={settings.doorArea} onChange={(v) => onChange({ doorArea: v })} step={0.1} />
        <NumberField label="Windows" value={settings.windows} onChange={(v) => onChange({ windows: v })} />
        <NumberField label="Window m² ea" value={settings.windowArea} onChange={(v) => onChange({ windowArea: v })} step={0.1} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings.includeCeiling}
          onChange={(e) => onChange({ includeCeiling: e.target.checked })}
        />
        Include ceiling
      </label>

      <div className="space-y-1 rounded-md bg-slate-50 p-2 dark:bg-slate-800/40">
        <Row label="Wall Area" value={formatArea(wallArea, areaUnit)} />
        {settings.includeCeiling && <Row label="Ceiling Area" value={formatArea(ceilingArea, areaUnit)} />}
        <Row label="Deductions" value={`− ${formatArea(deductions, areaUnit)}`} accent="red" />
        <div className="border-t border-border pt-1">
          <Row label="Paintable Area" value={formatArea(paintable, areaUnit)} strong accent="green" />
        </div>
        <Row label={`Paint (${settings.coats} coats)`} value={`${litres.toFixed(1)} L`} strong accent="blue" />
      </div>
      <button
        onClick={() =>
          downloadCSV(`${projectName}-paint.csv`, [
            ['Metric', 'Value', 'Unit'],
            ['Wall Area', convertArea(wallArea, areaUnit).toFixed(2), u.short],
            ['Ceiling Area', convertArea(ceilingArea, areaUnit).toFixed(2), u.short],
            ['Deductions', convertArea(deductions, areaUnit).toFixed(2), u.short],
            ['Paintable Area', convertArea(paintable, areaUnit).toFixed(2), u.short],
            ['Coats', settings.coats, ''],
            ['Paint Required', litres.toFixed(1), 'L'],
          ])
        }
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent"
      >
        <Download className="h-3.5 w-3.5" />
        Export paint (CSV)
      </button>
    </div>
  );
}

function RoofingPanel({ netArea, settings, onChange, projectName, areaUnit = 'm2' }) {
  const u = getAreaUnit(areaUnit);
  const roofArea = netArea * (settings.pitchMultiplier || 1);
  const withWaste = roofArea * (1 + (settings.wastePercentage || 0) / 100);

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <p className="text-xs font-semibold text-foreground">Roofing parameters</p>
      <p className="text-xs text-muted-foreground">
        Actual roof area = plan (net) area × pitch multiplier. Common pitch multipliers: 4:12 = 1.054,
        6:12 = 1.118, 9:12 = 1.25, 12:12 = 1.414.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Pitch multiplier"
          value={settings.pitchMultiplier}
          onChange={(v) => onChange({ pitchMultiplier: v })}
          step={0.001}
          min={1}
        />
        <NumberField
          label="Waste %"
          value={settings.wastePercentage}
          onChange={(v) => onChange({ wastePercentage: v })}
          step={1}
        />
      </div>
      <div className="space-y-1 rounded-md bg-slate-50 p-2 dark:bg-slate-800/40">
        <Row label="Plan Area" value={formatArea(netArea, areaUnit)} />
        <Row label="Roof Area" value={formatArea(roofArea, areaUnit)} accent="blue" />
        <div className="border-t border-border pt-1">
          <Row label={`With ${settings.wastePercentage}% waste`} value={formatArea(withWaste, areaUnit)} strong accent="green" />
        </div>
      </div>
      <button
        onClick={() =>
          downloadCSV(`${projectName}-roofing.csv`, [
            ['Metric', 'Value', 'Unit'],
            ['Plan Area', convertArea(netArea, areaUnit).toFixed(2), u.short],
            ['Pitch Multiplier', settings.pitchMultiplier, ''],
            ['Roof Area', convertArea(roofArea, areaUnit).toFixed(2), u.short],
            ['Waste %', settings.wastePercentage, ''],
            ['Total with Waste', convertArea(withWaste, areaUnit).toFixed(2), u.short],
          ])
        }
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent"
      >
        <Download className="h-3.5 w-3.5" />
        Export roofing (CSV)
      </button>
    </div>
  );
}

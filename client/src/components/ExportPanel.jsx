// ASC 3D Takeoff — Review & Export (Sprint 2, Tasks 2/3/4).
//
// The export now derives every figure from the SAME live geometry the sidebar uses
// (`computeProjectStats`) — so it can never show stale numbers after a calibration,
// recalibration, unit change, polygon edit or exclusion change. The table, the CSV and the
// JSON all adapt to the active measurement mode (Area / Tile / Paint / Roofing / Volume) and
// honour the selected display unit (m² / ft²). No generic one-size table, no cached values.

import React, { useState } from 'react';
import { FileText, FileSpreadsheet, Ruler, Printer, Loader2 } from 'lucide-react';
import useStore from '../store/useStore';
import { calculateTileRequirements } from '../utils/calculations';
import { computeProjectStats } from '../utils/measurementStats';
import { buildDetailedExport } from '../utils/measurementExport';
import SpacePdfExport, { printableSpaces } from './takeoff/SpacePdfExport';
import {
  AREA_UNITS,
  getAreaUnit,
  convertArea,
  convertDistance,
  formatArea,
  formatDistance,
} from '../utils/units';

const MODE_LABELS = {
  area: 'Area',
  length: 'Length',
  volume: 'Volume',
  tile: 'Tile',
  paint: 'Paint',
  roofing: 'Roofing',
};

// Build the per-mode table model: column defs + one row per room + a totals row.
// Each column: { key, label, align, value(row) -> string, csv(row) -> raw }.
function buildModel({ mode, perRoom, totals, areaUnit, volumeHeight, paintSettings, roofingSettings }) {
  const u = getAreaUnit(areaUnit);
  const areaHdr = `Area (${u.short})`;
  const lenHdr = `(${u.linearShort})`;
  const a = (m2) => convertArea(m2, areaUnit); // number in display unit
  const d = (m) => convertDistance(m, areaUnit);

  if (mode === 'tile') {
    const rowFor = ({ room, stats }) => {
      const ts = room.tileSettings || {};
      const req = calculateTileRequirements(stats.tileArea, ts);
      return {
        name: room.name,
        tileArea: stats.tileArea,
        size: `${ts.tileWidth || 600}×${ts.tileLength || 600}`,
        waste: `${ts.wastePercentage ?? 10}%`,
        tiles: req.tilesNeeded,
        boxes: req.boxesNeeded,
      };
    };
    const rows = perRoom.map(rowFor);
    const totalTiles = rows.reduce((s, r) => s + r.tiles, 0);
    const totalBoxes = rows.reduce((s, r) => s + r.boxes, 0);
    return {
      columns: [
        { key: 'name', label: 'Space', align: 'left', value: (r) => r.name, csv: (r) => r.name },
        { key: 'tileArea', label: `Tile ${areaHdr}`, align: 'right', value: (r) => a(r.tileArea).toFixed(2), csv: (r) => a(r.tileArea).toFixed(2) },
        { key: 'size', label: 'Tile Size (mm)', align: 'right', value: (r) => r.size, csv: (r) => r.size },
        { key: 'waste', label: 'Waste', align: 'right', value: (r) => r.waste, csv: (r) => r.waste },
        { key: 'tiles', label: 'Tiles', align: 'right', value: (r) => r.tiles.toLocaleString(), csv: (r) => r.tiles },
        { key: 'boxes', label: 'Boxes', align: 'right', value: (r) => String(r.boxes), csv: (r) => r.boxes },
      ],
      rows,
      totalRow: { name: 'TOTAL', tileArea: totals.tileArea, size: '', waste: '', tiles: totalTiles, boxes: totalBoxes },
      cards: [
        { title: 'Total Spaces', value: String(totals.spaceCount) },
        { title: `Tile ${areaHdr}`, value: formatArea(totals.tileArea, areaUnit) },
        { title: 'Boxes Needed', value: String(totalBoxes) },
      ],
    };
  }

  if (mode === 'paint') {
    const h = Number(volumeHeight) || 0;
    const ps = paintSettings || {};
    const rowFor = ({ room, stats }) => {
      const wallArea = stats.perimeter * h;
      const ceilingArea = ps.includeCeiling ? stats.netArea : 0;
      const deductions = (ps.doors || 0) * (ps.doorArea || 0) + (ps.windows || 0) * (ps.windowArea || 0);
      const paintable = Math.max(0, wallArea + ceilingArea - deductions);
      const litres = ps.coveragePerLitre > 0 ? (paintable * (ps.coats || 1)) / ps.coveragePerLitre : 0;
      return { name: room.name, wallArea, ceilingArea, deductions, paintable, litres };
    };
    const rows = perRoom.map(rowFor);
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    return {
      columns: [
        { key: 'name', label: 'Space', align: 'left', value: (r) => r.name, csv: (r) => r.name },
        { key: 'wallArea', label: `Wall ${areaHdr}`, align: 'right', value: (r) => a(r.wallArea).toFixed(2), csv: (r) => a(r.wallArea).toFixed(2) },
        { key: 'ceilingArea', label: `Ceiling ${areaHdr}`, align: 'right', value: (r) => a(r.ceilingArea).toFixed(2), csv: (r) => a(r.ceilingArea).toFixed(2) },
        { key: 'deductions', label: `Deductions ${areaHdr}`, align: 'right', value: (r) => a(r.deductions).toFixed(2), csv: (r) => a(r.deductions).toFixed(2) },
        { key: 'paintable', label: `Paintable ${areaHdr}`, align: 'right', value: (r) => a(r.paintable).toFixed(2), csv: (r) => a(r.paintable).toFixed(2) },
        { key: 'litres', label: 'Paint (L)', align: 'right', value: (r) => r.litres.toFixed(1), csv: (r) => r.litres.toFixed(1) },
      ],
      rows,
      totalRow: { name: 'TOTAL', wallArea: sum('wallArea'), ceilingArea: sum('ceilingArea'), deductions: sum('deductions'), paintable: sum('paintable'), litres: sum('litres') },
      cards: [
        { title: `Paintable ${areaHdr}`, value: formatArea(sum('paintable'), areaUnit) },
        { title: `Paint (${ps.coats || 1} coats)`, value: `${sum('litres').toFixed(1)} L` },
        { title: 'Total Spaces', value: String(totals.spaceCount) },
      ],
    };
  }

  if (mode === 'roofing') {
    const rs = roofingSettings || {};
    const pitch = rs.pitchMultiplier || 1;
    const waste = rs.wastePercentage || 0;
    const rowFor = ({ room, stats }) => {
      const roofArea = stats.netArea * pitch;
      const withWaste = roofArea * (1 + waste / 100);
      return { name: room.name, planArea: stats.netArea, roofArea, withWaste };
    };
    const rows = perRoom.map(rowFor);
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    return {
      columns: [
        { key: 'name', label: 'Space', align: 'left', value: (r) => r.name, csv: (r) => r.name },
        { key: 'planArea', label: `Plan ${areaHdr}`, align: 'right', value: (r) => a(r.planArea).toFixed(2), csv: (r) => a(r.planArea).toFixed(2) },
        { key: 'roofArea', label: `Roof ${areaHdr}`, align: 'right', value: (r) => a(r.roofArea).toFixed(2), csv: (r) => a(r.roofArea).toFixed(2) },
        { key: 'withWaste', label: `With ${waste}% Waste ${u.short}`, align: 'right', value: (r) => a(r.withWaste).toFixed(2), csv: (r) => a(r.withWaste).toFixed(2) },
      ],
      rows,
      totalRow: { name: 'TOTAL', planArea: sum('planArea'), roofArea: sum('roofArea'), withWaste: sum('withWaste') },
      cards: [
        { title: `Plan ${areaHdr}`, value: formatArea(sum('planArea'), areaUnit) },
        { title: `Roof ${areaHdr} (×${pitch})`, value: formatArea(sum('roofArea'), areaUnit) },
        { title: `With ${waste}% Waste`, value: formatArea(sum('withWaste'), areaUnit) },
      ],
    };
  }

  if (mode === 'volume') {
    const h = Number(volumeHeight) || 0;
    const rowFor = ({ room, stats }) => ({ name: room.name, netArea: stats.netArea, height: h, volume: stats.netArea * h });
    const rows = perRoom.map(rowFor);
    const sumVol = rows.reduce((s, r) => s + r.volume, 0);
    const volUnit = areaUnit === 'ft2' ? 'ft³' : 'm³';
    const volDisp = (m3) => (areaUnit === 'ft2' ? m3 * 35.3146667 : m3);
    return {
      columns: [
        { key: 'name', label: 'Space', align: 'left', value: (r) => r.name, csv: (r) => r.name },
        { key: 'netArea', label: `Net ${areaHdr}`, align: 'right', value: (r) => a(r.netArea).toFixed(2), csv: (r) => a(r.netArea).toFixed(2) },
        { key: 'height', label: `Height ${lenHdr}`, align: 'right', value: (r) => d(r.height).toFixed(2), csv: (r) => d(r.height).toFixed(2) },
        { key: 'volume', label: `Volume (${volUnit})`, align: 'right', value: (r) => volDisp(r.volume).toFixed(2), csv: (r) => volDisp(r.volume).toFixed(2) },
      ],
      rows,
      totalRow: { name: 'TOTAL', netArea: totals.netArea, height: h, volume: sumVol },
      cards: [
        { title: `Net ${areaHdr}`, value: formatArea(totals.netArea, areaUnit) },
        { title: `Height ${lenHdr}`, value: formatDistance(h, areaUnit) },
        { title: `Total Volume (${volUnit})`, value: `${volDisp(sumVol).toFixed(2)} ${volUnit}` },
      ],
    };
  }

  // Length — reports the quantity it measures and nothing else. Every other mode already gets
  // the table its type calls for; without this branch Length would fall through to Area's and
  // head a set of wall runs with gross/excluded/net area columns that are all zero.
  //
  // Same `lineLength`/`lineCount` the sidebar reads, so the export can't disagree with what the
  // user saw while measuring. Area's table below is untouched.
  if (mode === 'length') {
    const rowFor = ({ room, stats }) => ({
      name: room.name,
      lineCount: stats.lineCount,
      lineLength: stats.lineLength,
    });
    const rows = perRoom.map(rowFor);
    return {
      columns: [
        { key: 'name', label: 'Space', align: 'left', value: (r) => r.name, csv: (r) => r.name },
        { key: 'lineCount', label: 'Paths', align: 'right', value: (r) => String(r.lineCount), csv: (r) => r.lineCount },
        { key: 'lineLength', label: `Total Length ${lenHdr}`, align: 'right', value: (r) => d(r.lineLength).toFixed(2), csv: (r) => d(r.lineLength).toFixed(2) },
      ],
      rows,
      totalRow: { name: 'TOTAL', lineCount: totals.lineCount, lineLength: totals.lineLength },
      cards: [
        { title: `Total Length ${lenHdr}`, value: formatDistance(totals.lineLength, areaUnit) },
        { title: 'Paths', value: String(totals.lineCount) },
      ],
    };
  }

  // Area (default)
  const rowFor = ({ room, stats }) => ({
    name: room.name,
    grossArea: stats.grossArea,
    excludedArea: stats.excludedArea,
    netArea: stats.netArea,
    perimeter: stats.perimeter,
    lineLength: stats.lineLength,
  });
  const rows = perRoom.map(rowFor);
  // Length measurements (traced wall runs) are a separate quantity from ring perimeters, so
  // they get their own column and card — never folded into Perimeter, which would double-count
  // a user who measured a wall both ways. The column only appears once such a measurement
  // exists, leaving the Area export byte-identical for every project that has none.
  const hasLines = (totals.lineCount || 0) > 0;
  const lengthColumn = {
    key: 'lineLength',
    label: `Length ${lenHdr}`,
    align: 'right',
    value: (r) => d(r.lineLength || 0).toFixed(2),
    csv: (r) => d(r.lineLength || 0).toFixed(2),
  };
  return {
    columns: [
      { key: 'name', label: 'Space', align: 'left', value: (r) => r.name, csv: (r) => r.name },
      { key: 'grossArea', label: `Gross ${areaHdr}`, align: 'right', value: (r) => a(r.grossArea).toFixed(2), csv: (r) => a(r.grossArea).toFixed(2) },
      { key: 'excludedArea', label: `Excluded ${areaHdr}`, align: 'right', value: (r) => a(r.excludedArea).toFixed(2), csv: (r) => a(r.excludedArea).toFixed(2) },
      { key: 'netArea', label: `Net ${areaHdr}`, align: 'right', value: (r) => a(r.netArea).toFixed(2), csv: (r) => a(r.netArea).toFixed(2) },
      { key: 'perimeter', label: `Perimeter ${lenHdr}`, align: 'right', value: (r) => d(r.perimeter).toFixed(2), csv: (r) => d(r.perimeter).toFixed(2) },
      ...(hasLines ? [lengthColumn] : []),
    ],
    rows,
    totalRow: { name: 'TOTAL', grossArea: totals.grossArea, excludedArea: totals.excludedArea, netArea: totals.netArea, perimeter: totals.perimeter, lineLength: totals.lineLength },
    cards: [
      { title: 'Total Spaces', value: String(totals.spaceCount) },
      { title: `Net ${areaHdr}`, value: formatArea(totals.netArea, areaUnit) },
      { title: `Perimeter ${lenHdr}`, value: formatDistance(totals.perimeter, areaUnit) },
      ...(hasLines
        ? [{ title: `Measured Length ${lenHdr}`, value: formatDistance(totals.lineLength, areaUnit) }]
        : []),
    ],
  };
}

// --- detailed / object-level export (Priorities 3/5/6/7) --------------------
const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const toVolume = (m3, areaUnit) => (areaUnit === 'ft2' ? m3 * 35.3146667 : m3);
const volUnit = (areaUnit) => (areaUnit === 'ft2' ? 'ft³' : 'm³');
const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

// One row per MEASUREMENT — every field a quantity surveyor needs to verify the take-off.
function buildMeasurementCsv({ groups, projectName, areaUnit, is3D }) {
  const u = getAreaUnit(areaUnit);
  const a = (m2) => convertArea(m2, areaUnit).toFixed(2);
  const d = (m) => convertDistance(m, areaUnit).toFixed(2);
  // TASK 6 — the modifier travels with the measurement it adjusted. RAW first, then what was
  // applied, then the ADJUSTED result: a surveyor can re-derive the third column from the first
  // two, which is the whole reason the raw figure is preserved rather than overwritten.
  const header = [
    'Project', 'Space', 'Measurement Name', 'Building Element Type', 'Classification', 'Subtype', 'Color', 'Measurement Type',
    `Area (${u.short})`, `Perimeter (${u.linearShort})`, `Width (${u.linearShort})`, `Length (${u.linearShort})`,
    `Height (${u.linearShort})`, `Volume (${volUnit(areaUnit)})`,
    'Modifier', 'Modifier Factor', `Adjusted Area (${u.short})`, `Adjusted Length (${u.linearShort})`,
    ...(is3D ? [`Adjusted Volume (${volUnit(areaUnit)})`] : []),
    'Sides', 'Notes', 'Created', 'Updated',
  ];
  const rows = [];
  for (const g of groups) {
    for (const m of g.items) {
      rows.push([
        // Colour is exported by NAME ("Orange"), never as a hex code — it is the same name the
        // printed Space PDF prints, so a spreadsheet row and a drawing correlate at a glance.
        projectName, m.spaceName, m.name, g.elementName, m.classification || '', m.subtype || '', m.colorName, m.measurementType,
        a(m.area), d(m.perimeter), d(m.width), d(m.length),
        is3D ? d(m.height || 0) : '', is3D ? toVolume(m.volume || 0, areaUnit).toFixed(2) : '',
        m.modifierLabel, m.modifierMultiplier, a(m.adjustedArea || 0), d(m.adjustedLength || 0),
        ...(is3D ? [toVolume(m.adjustedVolume || 0, areaUnit).toFixed(2)] : []),
        m.objectCount, m.notes, fmtDate(m.createdAt), fmtDate(m.updatedAt),
      ]);
    }
    // Element-type subtotal row.
    rows.push([
      '', '', `${g.elementName} — SUBTOTAL`, g.elementName, g.classification || '', '', '', '',
      a(g.subtotal.area), d(g.subtotal.perimeter), '', '', '',
      is3D ? toVolume(g.subtotal.volume || 0, areaUnit).toFixed(2) : '',
      '', '', a(g.subtotal.adjustedArea), d(g.subtotal.adjustedLineLength),
      ...(is3D ? [toVolume(g.subtotal.adjustedVolume || 0, areaUnit).toFixed(2)] : []),
      g.subtotal.count, '', '', '',
    ]);
  }
  return [header, ...rows].map((r) => r.map(csvEsc).join(',')).join('\n');
}

// One row per OBJECT (polygon edge) — the raw side lengths that reconstruct each area.
function buildObjectsCsv({ groups, projectName, areaUnit, is3D }) {
  const u = getAreaUnit(areaUnit);
  const d = (m) => convertDistance(m, areaUnit).toFixed(3);
  const a = (m2) => convertArea(m2, areaUnit).toFixed(3);
  const header = [
    'Project', 'Space', 'Measurement', 'Building Element Type', 'Object',
    `Length (${u.linearShort})`, ...(is3D ? [`Height (${u.linearShort})`, `Object Area (${u.short})`] : []),
  ];
  const rows = [];
  for (const g of groups) {
    for (const m of g.items) {
      for (const o of m.objects) {
        rows.push([
          projectName, m.spaceName, m.name, g.elementName, o.name,
          d(o.length), ...(is3D ? [d(o.height || 0), a(o.area || 0)] : []),
        ]);
      }
    }
  }
  return [header, ...rows].map((r) => r.map(csvEsc).join(',')).join('\n');
}

function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const ExportPanel = () => {
  const projectName = useStore((s) => s.projectName);
  const rooms = useStore((s) => s.rooms);
  const pdfPages = useStore((s) => s.pdfPages);
  const measurementMode = useStore((s) => s.measurementMode);
  const areaUnit = useStore((s) => s.areaUnit);
  const setAreaUnit = useStore((s) => s.setAreaUnit);
  const volumeHeight = useStore((s) => s.volumeHeight);
  const paintSettings = useStore((s) => s.paintSettings);
  const roofingSettings = useStore((s) => s.roofingSettings);
  const modifiers = useStore((s) => s.modifiers);

  const { perRoom, totals, anyCalibrated } = computeProjectStats(rooms);
  const model = buildModel({
    mode: measurementMode,
    perRoom,
    totals,
    areaUnit,
    volumeHeight,
    paintSettings,
    roofingSettings,
  });
  const modeLabel = MODE_LABELS[measurementMode] || 'Area';
  const safeName = (projectName || 'takeoff').replace(/[^\w.-]+/g, '_');

  // Detailed, category-grouped breakdown (Priorities 3/5/6/7). Independent of the mode-aware
  // summary table above — this is the itemised, object-level view for third-party verification.
  const is3D = measurementMode === 'volume';
  const detailed = buildDetailedExport(rooms, {
    is3D,
    defaultHeight: Number(volumeHeight) || 0,
    // TASK 6/7 — the modifier context the shared resolver needs. Per-room tile settings are
    // layered on inside flattenMeasurements; these are the workspace-level inputs.
    modifierContext: { mode: measurementMode, modifiers, roofingSettings },
  });
  const u = getAreaUnit(areaUnit);

  // --- Space blueprint PDFs (TASK 1) ----------------------------------------
  // The blueprint each Space was measured on, with that Space's overlays and nothing else. One
  // page per Space; exporting a single Space simply yields a one-page file.
  const [pdfJob, setPdfJob] = useState(null);
  const [pdfProgress, setPdfProgress] = useState(null);
  const spaces = printableSpaces(rooms, pdfPages);
  const exportSpacePdf = (list, suffix) =>
    setPdfJob({ spaces: list, filename: `${safeName}-${suffix}.pdf` });

  const handleExportMeasurementsCSV = () => {
    const csv = buildMeasurementCsv({ groups: detailed.groups, projectName, areaUnit, is3D });
    download(`${safeName}-measurements.csv`, csv, 'text/csv');
  };
  const handleExportObjectsCSV = () => {
    const csv = buildObjectsCsv({ groups: detailed.groups, projectName, areaUnit, is3D });
    download(`${safeName}-objects.csv`, csv, 'text/csv');
  };
  const handleExportDetailedJSON = () => {
    const data = {
      project: projectName,
      exportDate: new Date().toISOString(),
      unit: u.short,
      linearUnit: u.linearShort,
      measurementMode,
      buildingElements: detailed.groups.map((g) => ({
        elementType: g.elementName,
        classification: g.classification,
        color: g.colorName,
        colorHex: g.color,
        subtotal: {
          area: convertArea(g.subtotal.area, areaUnit),
          perimeter: convertDistance(g.subtotal.perimeter, areaUnit),
          count: g.subtotal.count,
          adjustedArea: convertArea(g.subtotal.adjustedArea, areaUnit),
          ...(is3D ? { volume: toVolume(g.subtotal.volume, areaUnit), adjustedVolume: toVolume(g.subtotal.adjustedVolume, areaUnit) } : {}),
        },
        measurements: g.items.map((m) => ({
          name: m.name,
          elementType: g.elementName,
          classification: m.classification,
          subtype: m.subtype,
          color: m.colorName,
          colorHex: m.color,
          measurementType: m.measurementType,
          space: m.spaceName,
          area: convertArea(m.area, areaUnit),
          perimeter: convertDistance(m.perimeter, areaUnit),
          width: convertDistance(m.width, areaUnit),
          length: convertDistance(m.length, areaUnit),
          ...(is3D ? { height: convertDistance(m.height || 0, areaUnit), volume: toVolume(m.volume || 0, areaUnit) } : {}),
          // The modifier, described AND decomposed, next to the raw figures it adjusted.
          modifier: {
            label: m.modifierLabel,
            factor: m.modifier.factor,
            wastePercent: m.modifier.wastePercent,
            multiplier: m.modifierMultiplier,
            source: m.modifier.source,
          },
          adjustedArea: convertArea(m.adjustedArea || 0, areaUnit),
          adjustedLength: convertDistance(m.adjustedLength || 0, areaUnit),
          ...(is3D ? { adjustedVolume: toVolume(m.adjustedVolume || 0, areaUnit) } : {}),
          notes: m.notes,
          createdAt: m.createdAt,
          updatedAt: m.updatedAt,
          objects: m.objects.map((o) => ({
            name: o.name,
            length: convertDistance(o.length, areaUnit),
            ...(is3D ? { height: convertDistance(o.height || 0, areaUnit), area: convertArea(o.area || 0, areaUnit) } : {}),
          })),
        })),
      })),
      grandTotal: {
        count: detailed.grandTotal.count,
        area: convertArea(detailed.grandTotal.area, areaUnit),
        perimeter: convertDistance(detailed.grandTotal.perimeter, areaUnit),
        adjustedArea: convertArea(detailed.grandTotal.adjustedArea, areaUnit),
        adjustedLength: convertDistance(detailed.grandTotal.adjustedLineLength, areaUnit),
        ...(is3D
          ? {
              volume: toVolume(detailed.grandTotal.volume, areaUnit),
              adjustedVolume: toVolume(detailed.grandTotal.adjustedVolume, areaUnit),
            }
          : {}),
      },
    };
    download(`${safeName}-detailed.json`, JSON.stringify(data, null, 2), 'application/json');
  };

  const handleExportCSV = () => {
    const header = model.columns.map((c) => c.label).join(',');
    const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const body = model.rows.map((r) => model.columns.map((c) => esc(c.csv(r))).join(','));
    const totalLine = model.columns.map((c) => esc(c.csv(model.totalRow) ?? '')).join(',');
    const csv = [header, ...body, totalLine].join('\n');
    download(`${safeName}-${measurementMode}.csv`, csv, 'text/csv');
  };

  const handleExportJSON = () => {
    const data = {
      projectName,
      mode: measurementMode,
      unit: getAreaUnit(areaUnit).short,
      linearUnit: getAreaUnit(areaUnit).linearShort,
      exportDate: new Date().toISOString(),
      spaces: model.rows.map((r) => {
        const o = {};
        model.columns.forEach((c) => {
          o[c.key] = c.csv(r);
        });
        return o;
      }),
      totals: (() => {
        const o = {};
        model.columns.forEach((c) => {
          o[c.key] = c.csv(model.totalRow);
        });
        return o;
      })(),
    };
    download(`${safeName}-${measurementMode}.json`, JSON.stringify(data, null, 2), 'application/json');
  };

  return (
    <div className="h-full overflow-auto p-3 pb-24 sm:p-6">
      <div className="max-w-6xl mx-auto">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="mb-1 text-xl font-bold sm:text-2xl">Review &amp; Export</h2>
            <p className="text-muted-foreground">
              {modeLabel} measurement — live figures, always in sync with your drawing.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Units</span>
            <div className="inline-flex overflow-hidden rounded-md border border-border">
              {AREA_UNITS.map((au) => (
                <button
                  key={au.value}
                  type="button"
                  onClick={() => setAreaUnit(au.value)}
                  className={`px-3 py-1.5 text-sm font-medium transition-colors ${
                    areaUnit === au.value
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-background text-slate-600 hover:bg-accent'
                  }`}
                >
                  {au.short}
                </button>
              ))}
            </div>
          </div>
        </div>

        {!anyCalibrated && rooms.length > 0 && (
          <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
            No calibrated spaces yet. Calibrate a drawing&apos;s scale to see measured values.
          </div>
        )}

        {/* Summary Cards (mode-specific) */}
        <div className="grid grid-cols-2 gap-3 mb-6 sm:gap-4 md:grid-cols-3">
          {model.cards.map((c) => (
            <SummaryCard key={c.title} title={c.title} value={c.value} />
          ))}
        </div>

        {/* Table (mode-specific columns) */}
        <div className="bg-card border border-border rounded-lg overflow-hidden mb-6">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted">
                <tr>
                  {model.columns.map((c) => (
                    <th
                      key={c.key}
                      className={`px-4 py-3 text-sm font-semibold ${
                        c.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {model.rows.map((r, i) => (
                  <tr key={i} className="hover:bg-muted/50">
                    {model.columns.map((c) => (
                      <td
                        key={c.key}
                        className={`px-4 py-3 text-sm ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                      >
                        {c.value(r)}
                      </td>
                    ))}
                  </tr>
                ))}
                {model.rows.length > 0 && (
                  <tr className="bg-muted font-semibold">
                    {model.columns.map((c) => (
                      <td
                        key={c.key}
                        className={`px-4 py-3 text-sm ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                      >
                        {c.value(model.totalRow)}
                      </td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Detailed, element-grouped measurement breakdown (Priorities 3/5/6/7). Each building
            element type is summed on its own — balconies and hallways never merge — and each
            measurement lists its constituent sides with individual lengths so a third-party
            quantity surveyor can independently verify every area. */}
        {detailed.grandTotal.count > 0 && (
          <div className="mb-6">
            <h3 className="mb-3 text-lg font-semibold">Measurement Breakdown by Building Element</h3>
            <div className="space-y-4">
              {detailed.groups.map((g) => (
                <div key={g.elementId} className="overflow-hidden rounded-lg border border-border bg-card">
                  <div
                    className="flex items-center justify-between px-4 py-2.5"
                    style={{ backgroundColor: `${g.color}1a`, borderLeft: `4px solid ${g.color}` }}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <span
                        className="inline-block h-3.5 w-3.5 rounded-sm"
                        style={{ backgroundColor: g.color }}
                        title={g.colorName}
                      />
                      {g.elementName}
                      {g.classification && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                          {g.classification}
                        </span>
                      )}
                      <span className="text-xs font-normal text-muted-foreground">
                        ({g.subtotal.count} {g.subtotal.count === 1 ? 'measurement' : 'measurements'})
                      </span>
                    </span>
                    <span className="text-sm font-semibold">
                      Subtotal: {formatArea(g.subtotal.area, areaUnit)}
                      {/* Adjusted subtotal appears only when a modifier actually changed it, so
                          an unmodified project's export reads exactly as it always did. */}
                      {g.subtotal.adjustedArea !== g.subtotal.area && (
                        <span className="ml-1 text-primary">
                          → {formatArea(g.subtotal.adjustedArea, areaUnit)}
                        </span>
                      )}
                      {is3D && ` · ${toVolume(g.subtotal.volume, areaUnit).toFixed(2)} ${volUnit(areaUnit)}`}
                    </span>
                  </div>
                  <div className="divide-y divide-border">
                    {g.items.map((m) => (
                      <div key={m.id} className="px-4 py-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-medium">
                            {m.name}
                            {m.subtype && (
                              <span className="ml-2 text-xs text-muted-foreground">· {m.subtype}</span>
                            )}
                          </span>
                          <span className="text-sm text-slate-700">
                            {m.calibrated ? formatArea(m.area, areaUnit) : 'Not calibrated'}
                            {' · '}
                            {formatDistance(m.perimeter, areaUnit)} perim.
                            {is3D && ` · H ${formatDistance(m.height || 0, areaUnit)} · ${toVolume(m.volume || 0, areaUnit).toFixed(2)} ${volUnit(areaUnit)}`}
                          </span>
                        </div>
                        {/* TASK 6 — the modifier line: raw × multiplier = adjusted, spelled out.
                            Shown only when a modifier applies, so unmodified rows are unchanged. */}
                        {m.modifierMultiplier !== 1 && (
                          <div className="mt-1 text-xs font-medium text-primary">
                            {m.modifierLabel}: {formatArea(m.area, areaUnit)} × {m.modifierMultiplier} ={' '}
                            {formatArea(m.adjustedArea || 0, areaUnit)}
                            {m.isLine &&
                              ` · ${formatDistance(m.totalLength, areaUnit)} → ${formatDistance(m.adjustedLength || 0, areaUnit)}`}
                            {is3D &&
                              ` · ${toVolume(m.volume || 0, areaUnit).toFixed(2)} → ${toVolume(m.adjustedVolume || 0, areaUnit).toFixed(2)} ${volUnit(areaUnit)}`}
                          </div>
                        )}
                        {/* Per-object (edge) breakdown — the raw side lengths. */}
                        {m.objects.length > 0 && m.calibrated && (
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            {m.objects.map((o, i) => (
                              <span key={i}>
                                {o.name}: {formatDistance(o.length, areaUnit)}
                                {is3D && ` × H ${formatDistance(o.height || 0, areaUnit)} = ${formatArea(o.area || 0, areaUnit)}`}
                              </span>
                            ))}
                          </div>
                        )}
                        {m.notes && <div className="mt-1 text-xs italic text-slate-500">{m.notes}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between rounded-lg bg-primary/10 px-4 py-3">
              <span className="font-semibold">Grand Total ({detailed.grandTotal.count} measurements)</span>
              <span className="font-bold">
                {formatArea(detailed.grandTotal.area, areaUnit)}
                {detailed.grandTotal.adjustedArea !== detailed.grandTotal.area && (
                  <span className="ml-1 text-primary">
                    → {formatArea(detailed.grandTotal.adjustedArea, areaUnit)} adjusted
                  </span>
                )}
                {is3D && ` · ${toVolume(detailed.grandTotal.volume, areaUnit).toFixed(2)} ${volUnit(areaUnit)}`}
              </span>
            </div>
          </div>
        )}

        {/* Space drawings — the blueprint each Space was measured on, overlaid with that Space's
            measurements in their own colours. Drawn by the same renderer as the Takeoff canvas,
            and the legend names each colour exactly as the spreadsheets do. */}
        {spaces.length > 0 && (
          <div className="mb-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold">Space Drawings (PDF)</h3>
              <button
                type="button"
                onClick={() => exportSpacePdf(spaces, 'space-drawings')}
                disabled={!!pdfJob}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
              >
                {pdfJob ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                {pdfJob
                  ? `Rendering ${pdfProgress?.done ?? 0}/${pdfProgress?.total ?? spaces.length}…`
                  : `All spaces (${spaces.length} ${spaces.length === 1 ? 'page' : 'pages'})`}
              </button>
            </div>
            <div className="overflow-hidden rounded-lg border border-border bg-card divide-y divide-border">
              {spaces.map(({ room, page, measurements }) => (
                <div key={room.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                  <span className="min-w-0">
                    <span className="font-medium">{room.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {measurements.length} {measurements.length === 1 ? 'measurement' : 'measurements'}
                      {' · '}
                      {page ? page.name || `Page ${page.pageNum}` : 'no blueprint page'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      exportSpacePdf([{ room, page, measurements }], (room.name || 'space').replace(/[^\w.-]+/g, '_'))
                    }
                    disabled={!!pdfJob}
                    className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-sm font-medium transition-colors hover:border-primary hover:text-primary disabled:opacity-60"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    PDF
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {rooms.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">
            <p>No spaces to export. Create and measure spaces first.</p>
          </div>
        )}

        {rooms.length > 0 && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <ExportButton
              icon={<FileSpreadsheet className="w-5 h-5" />}
              title="Detailed measurements (CSV)"
              description="One row per measurement — name, building element, classification, dimensions, notes"
              onClick={handleExportMeasurementsCSV}
            />
            <ExportButton
              icon={<FileSpreadsheet className="w-5 h-5" />}
              title="Object breakdown (CSV)"
              description={`One row per object/side with individual ${is3D ? 'length & height' : 'lengths'}`}
              onClick={handleExportObjectsCSV}
            />
            <ExportButton
              icon={<FileText className="w-5 h-5" />}
              title="Detailed export (JSON)"
              description="Full element → measurement → side tree for verification"
              onClick={handleExportDetailedJSON}
            />
            <ExportButton
              icon={<FileSpreadsheet className="w-5 h-5" />}
              title={`${modeLabel} summary (CSV)`}
              description={`Per-space ${modeLabel.toLowerCase()} totals in ${getAreaUnit(areaUnit).short}`}
              onClick={handleExportCSV}
            />
          </div>
        )}

        <div className="mt-8 p-4 bg-muted rounded-lg">
          <h3 className="font-semibold mb-2 flex items-center gap-2">
            <Ruler className="w-4 h-4" />
            Export Notes
          </h3>
          <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
            <li>All figures are recomputed live from your calibrated drawing — never cached.</li>
            <li>The table, CSV and JSON follow the selected measurement mode ({modeLabel}) and unit ({getAreaUnit(areaUnit).short}).</li>
            <li>Switch measurement mode from the Measure tab to change what is exported.</li>
            <li>
              Space Drawings print each Space&apos;s blueprint with only that Space&apos;s
              measurements, in the same colours — and name each colour the way the spreadsheets do.
            </li>
          </ul>
        </div>
      </div>

      {/* Off-screen renderer for the Space PDFs. Mounted only while a job is running. */}
      <SpacePdfExport
        job={pdfJob}
        projectName={projectName}
        areaUnit={areaUnit}
        is3D={is3D}
        volumeHeight={Number(volumeHeight) || 0}
        onProgress={(done, total) => setPdfProgress({ done, total })}
        onDone={() => {
          setPdfJob(null);
          setPdfProgress(null);
        }}
      />
    </div>
  );
};

const SummaryCard = ({ title, value }) => (
  <div className="min-w-0 rounded-lg border border-border bg-card p-3 sm:p-4">
    <div className="mb-1 text-xs text-muted-foreground sm:text-sm">{title}</div>
    <div className="break-words text-lg font-bold sm:text-2xl">{value}</div>
  </div>
);

const ExportButton = ({ icon, title, description, onClick }) => (
  <button
    onClick={onClick}
    className="flex items-start gap-4 p-4 bg-card border border-border rounded-lg hover:shadow-lg hover:border-primary transition-all text-left"
  >
    <div className="p-3 bg-primary/10 text-primary rounded-lg">{icon}</div>
    <div>
      <div className="font-semibold mb-1">{title}</div>
      <div className="text-sm text-muted-foreground">{description}</div>
    </div>
  </button>
);

export default ExportPanel;

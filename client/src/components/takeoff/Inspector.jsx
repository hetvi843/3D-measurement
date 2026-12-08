// ASC 3D Takeoff — Measurement Inspector (TASK 1).
//
// The contextual properties panel for the selected measurement. It was previously ~470 lines of
// JSX inlined in MeasurementCanvas, rendered INSIDE the scrolling sidebar with `bg-card` (a
// Tailwind class that compiled to nothing, because `card` was never registered) — which is why
// it was see-through, why its dropdowns were awkward, why its z-index fought the canvas, and why
// it was hard to close.
//
// It is now a real panel: its own component, on the FloatingPanel primitive, portalled above
// everything, opaque, draggable, resizable, minimizable, maximizable, dockable, Esc-to-close.
// The CONTENTS are unchanged in behaviour — same fields, same handlers, same semantics — because
// they were fine; it was the container that was broken.

import React from 'react';
import { Trash2, Package, Paintbrush, Eye, EyeOff, Plus, Minus, SlidersHorizontal } from 'lucide-react';
import FloatingPanel from '../ui/FloatingPanel';
import ColorPicker from '../ui/ColorPicker';
import ModifierControl from './ModifierControl';
import { describeModifier, normalizeModifier } from '../../utils/measurementModifier';
import { colorFields } from '../../utils/colorPalette';
import { elementOf, elementFields, subtypeFields } from '../../utils/measurementElement';
import { isLine, isClosed } from '../../utils/measurementKind';
import { edgeCount, pathLengthM } from '../../utils/geometry';
import { formatDistance } from '../../utils/units';

const TYPE_BADGE = [
  ['isExclusion', 'Exclusion Area', 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300'],
  ['isTileMarker', 'Tile Marker', 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'],
  ['isProduct', 'Product', 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300'],
  ['isPaint', 'Paint Area', 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300'],
];

const PAINT_SWATCHES = [
  '#ef4444', '#f97316', '#f59e0b', '#84cc16', '#10b981',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#6b7280',
];

export default function Inspector({
  measurement,
  onClose,
  onUpdateFields,
  onUpdateProperty,
  onDelete,
  elementTypes,
  subtypesFor,
  measurementMode,
  volumeHeight,
  areaUnit = 'm2',
  // The modifier that applies to this measurement when it has no override of its own — shown
  // so the user knows what they are overriding rather than guessing (Tasks 6/7).
  inheritedModifier = null,
  viewMode,
  activeRoom,
  creatingAsset,
  onCreateAsset,
  onOpenWallView,
  onToggleWallVisibility,
  onAddPointAfter,
  onDeletePoint,
  onHoverWall,
  onHoverPoint,
}) {
  if (!measurement) return null;

  const element = elementOf(measurement);
  // An open path (a wall run) vs a closed ring (a space). The panel is otherwise identical —
  // same fields, same handlers — it just stops offering the things a line has no meaning for.
  const line = isLine(measurement);
  const segmentCount = edgeCount(measurement.points || [], isClosed(measurement));
  const minPoints = line ? 2 : 3;
  // A length measurement is classified exactly like a space: "Exterior Wall" is a building
  // element, and classifying the run is what groups it in the sidebar and the export. So this
  // stays true for lines — they are a kind of measured element, not a lesser one.
  const isSpace =
    !measurement.isExclusion && !measurement.isTileMarker && !measurement.isProduct && !measurement.isPaint;
  const subtypes = measurement.buildingElementTypeId ? subtypesFor(measurement.buildingElementTypeId) : [];
  // The measurement's element type is classified but no longer in the offered list — it was
  // unpublished after this measurement was made. The classification is still valid (the name is
  // stored on the measurement itself), so the panel keeps showing it rather than losing it.
  const retiredElement =
    measurement.buildingElementTypeId &&
    !elementTypes.some((t) => t.id === measurement.buildingElementTypeId)
      ? { id: measurement.buildingElementTypeId, name: element.name }
      : null;

  // The badge names what the measurement IS. A path is neither a space boundary nor any of the
  // overlay types, so it gets its own label rather than being mislabelled "Space Boundary".
  const [badgeKey, badgeLabel, badgeClass] =
    TYPE_BADGE.find(([flag]) => measurement[flag]) ??
    (line
      ? [null, 'Length Measurement', 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300']
      : [null, 'Space Boundary', 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300']);
  void badgeKey;

  const floorCalibration = activeRoom?.calibration?.floor;
  const meterPerPixel = floorCalibration ? floorCalibration.mmPerPixel / 1000 : null;

  return (
    <FloatingPanel
      id="measurement-inspector"
      open
      onClose={onClose}
      title="Inspector"
      icon={
        <span
          className="inline-block h-3 w-3 flex-shrink-0 rounded-sm border border-black/10"
          style={{ backgroundColor: element.color }}
        />
      }
      defaultGeometry={{
        x: typeof window !== 'undefined' ? Math.max(24, window.innerWidth - 760) : 24,
        y: 96,
        width: 360,
        height: 560,
      }}
      actions={
        <button
          type="button"
          onClick={() => onDelete(measurement.id)}
          title="Delete measurement"
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      }
    >
      <div className="space-y-4">
        {/* Name — the canonical `name`; legacy `roomName` is kept in step so older exports and
            saved measurements keep working. */}
        <Field label="Name">
          <input
            type="text"
            value={measurement.name ?? measurement.roomName ?? ''}
            onChange={(e) =>
              onUpdateFields(measurement.id, { name: e.target.value, roomName: e.target.value })
            }
            placeholder="e.g. Unit 104 Balcony"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </Field>

        <span className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${badgeClass}`}>
          {badgeLabel}
        </span>

        {/* A path's headline figure, the way a space's is its area. Same primitive the canvas
            and the sidebar use, so the three can never disagree about one measurement. */}
        {line && meterPerPixel && (
          <div className="flex items-center justify-between rounded-md border border-border bg-muted/40 px-3 py-2">
            <span className="text-sm text-muted-foreground">Total Length</span>
            <span className="text-sm font-bold text-foreground">
              {formatDistance(pathLengthM(measurement.points || [], meterPerPixel, false), areaUnit)}
            </span>
          </div>
        )}

        {isSpace && (
          <>
            {/* The ONE shared classification (Category → Element Type → Subtype), configured in
                Settings → Asset Configuration and consumed here, by Assets, and by the export. */}
            <Field label="Building Element">
              <div className="flex items-center gap-2">
                <span
                  className="inline-block h-5 w-5 flex-shrink-0 rounded border border-border"
                  style={{ backgroundColor: element.color }}
                  title="Element colour"
                />
                <select
                  value={measurement.buildingElementTypeId || ''}
                  onChange={(e) => {
                    const type = elementTypes.find((t) => t.id === e.target.value);
                    onUpdateFields(measurement.id, elementFields(type));
                  }}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="">Unclassified</option>
                  {/* An element type that has since been UNPUBLISHED is no longer offered for new
                      measurements — but this one is already classified with it, and dropping it
                      from the list would make a valid, historical classification read as
                      "Unclassified". So it keeps its own entry, marked, and stays selectable
                      until the user chooses something else. */}
                  {retiredElement && (
                    <option value={retiredElement.id}>{retiredElement.name} · unpublished</option>
                  )}
                  {elementTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.parentClassification ? ` · ${t.parentClassification}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              {elementTypes.length === 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  No building element types configured yet — add them in Settings → Asset Configuration.
                </p>
              )}
            </Field>

            {subtypes.length > 0 && (
              <Field label="Subtype" hint="optional">
                <select
                  value={measurement.buildingElementSubtypeId || ''}
                  onChange={(e) => {
                    const sub = subtypes.find((s) => s.id === e.target.value);
                    onUpdateFields(measurement.id, subtypeFields(sub));
                  }}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="">— None —</option>
                  {subtypes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            {/* Colour is chosen from the approved palette, not typed as a hex — the name is
                what the spreadsheet and the printed PDF both use to identify this measurement. */}
            <Field label="Colour" hint={element.colorName}>
              <ColorPicker
                value={measurement.color || element.color}
                onChange={(c) => onUpdateFields(measurement.id, colorFields(c))}
              />
            </Field>

            {measurementMode === 'volume' && (
              <Field label="Height (m)" hint={`overrides the default ${volumeHeight}m`}>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={measurement.height ?? ''}
                  onChange={(e) =>
                    onUpdateFields(measurement.id, {
                      height: e.target.value === '' ? null : parseFloat(e.target.value),
                    })
                  }
                  placeholder={`${volumeHeight}`}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </Field>
            )}

            {/* TASK 6/7 — the shared modifier, overridden for THIS measurement. Switched off it
                inherits the workspace/mode modifier; the raw geometry is never touched either
                way, so the adjusted figure is always shown next to the measured one. */}
            <ModifierControl
              value={measurement.modifier}
              onChange={(patch) =>
                onUpdateFields(measurement.id, {
                  modifier: { ...normalizeModifier(measurement.modifier), ...patch },
                })
              }
              title="Measurement modifier"
              inheritedFrom={
                inheritedModifier && normalizeModifier(inheritedModifier).enabled
                  ? `Inherits the ${measurementMode} modifier: ${describeModifier(inheritedModifier)}.`
                  : 'No adjustment — this measurement exports its raw measured value.'
              }
            />

            <Field label="Notes">
              <textarea
                value={measurement.notes || ''}
                onChange={(e) => onUpdateFields(measurement.id, { notes: e.target.value })}
                placeholder="Optional notes for this measurement…"
                rows={2}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </Field>

            {/* Blueprint → Measurement → Asset. */}
            <button
              type="button"
              onClick={() => onCreateAsset(measurement)}
              disabled={creatingAsset}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              <Package className="h-4 w-4" />
              {creatingAsset ? 'Creating asset…' : 'Create Asset from measurement'}
            </button>
          </>
        )}

        {/* Exclusion toggle — a space whose area is SUBTRACTED from the net. Meaningless for a
            path: it encloses no area, so there is nothing to subtract. */}
        {!line && !measurement.isTileMarker && !measurement.isProduct && !measurement.isPaint && (
          <button
            type="button"
            onClick={() => {
              const makeExclusion = !measurement.isExclusion;
              onUpdateProperty(measurement.id, 'isExclusion', makeExclusion);
              onUpdateProperty(measurement.id, 'isRoomBoundary', !makeExclusion);
            }}
            className={`w-full rounded-md px-3 py-2 text-sm font-medium transition-colors ${
              measurement.isExclusion
                ? 'bg-blue-100 text-blue-800 hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-300'
                : 'bg-red-100 text-red-800 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-300'
            }`}
          >
            {measurement.isExclusion ? 'Convert to Space Boundary' : 'Mark as Exclusion Area'}
          </button>
        )}

        {measurement.isProduct && (
          <Section icon={Package} title="Product Settings" tone="purple">
            <Field label="Colour" small>
              <div className="flex gap-2">
                <input
                  type="color"
                  value={measurement.productColor || '#8b5cf6'}
                  onChange={(e) => onUpdateProperty(measurement.id, 'productColor', e.target.value)}
                  className="h-8 w-10 cursor-pointer rounded"
                />
                <input
                  type="text"
                  value={measurement.productColor || '#8b5cf6'}
                  onChange={(e) => onUpdateProperty(measurement.id, 'productColor', e.target.value)}
                  className="flex-1 rounded border border-input bg-background px-2 py-1 font-mono text-xs"
                />
              </div>
            </Field>
            <Field label="Height (meters)" small>
              <input
                type="number"
                value={measurement.productHeight || 1.0}
                onChange={(e) =>
                  onUpdateProperty(measurement.id, 'productHeight', parseFloat(e.target.value) || 1.0)
                }
                min="0.1"
                max="10"
                step="0.1"
                className="w-full rounded border border-input bg-background px-2 py-1 text-sm"
              />
            </Field>
          </Section>
        )}

        {measurement.isPaint && (
          <Section icon={Paintbrush} title="Paint Settings" tone="orange">
            <div className="mb-2 flex gap-2">
              <input
                type="color"
                value={measurement.paintColor || '#ef4444'}
                onChange={(e) => onUpdateProperty(measurement.id, 'paintColor', e.target.value)}
                className="h-8 w-10 cursor-pointer rounded"
              />
              <input
                type="text"
                value={measurement.paintColor || '#ef4444'}
                onChange={(e) => onUpdateProperty(measurement.id, 'paintColor', e.target.value)}
                className="flex-1 rounded border border-input bg-background px-2 py-1 font-mono text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {PAINT_SWATCHES.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => onUpdateProperty(measurement.id, 'paintColor', color)}
                  className={`h-6 w-6 rounded transition-transform ${
                    measurement.paintColor === color ? 'scale-110 ring-2 ring-primary ring-offset-1' : ''
                  }`}
                  style={{ backgroundColor: color }}
                  title={color}
                />
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {viewMode === 'floor'
                ? 'Floor paint — applied to the floor in the 3D view.'
                : 'Wall paint — applied to the walls in the 3D view.'}
            </p>
          </Section>
        )}

        {/* Walls / segments. A ring has one per vertex (the last wraps back to the first); an
            open path has one fewer and no wrap — listing a wall that isn't there would invite
            painting or hiding a wall the user never drew. */}
        {Array.isArray(measurement.points) && segmentCount >= 2 && (
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-sm font-medium">{line ? 'Segments' : 'Walls'}</label>
              <span className="text-xs text-muted-foreground">
                {line ? 'Lengths along the path' : 'Toggle visibility or paint'}
              </span>
            </div>
            <div className="space-y-2">
              {measurement.points.slice(0, segmentCount).map((point, idx) => {
                const next = measurement.points[(idx + 1) % measurement.points.length];
                const hidden = (measurement.hiddenWalls || []).includes(idx);
                const length = meterPerPixel
                  ? Math.hypot((next.x - point.x) * meterPerPixel, (next.y - point.y) * meterPerPixel)
                  : null;

                return (
                  <div
                    key={idx}
                    onMouseEnter={() => onHoverWall(idx)}
                    onMouseLeave={() => onHoverWall(null)}
                    className="flex items-center gap-2 rounded-md border border-input bg-background p-2 transition-colors hover:border-yellow-500"
                  >
                    <div className="flex-1">
                      <span className="block text-xs">
                        {line ? 'Segment' : 'Wall'} {idx + 1}
                      </span>
                      {length != null && (
                        <span className="text-xs text-muted-foreground">{length.toFixed(2)}m</span>
                      )}
                    </div>
                    {/* Painting and 3D visibility act on the walls of an enclosed space. A
                        length measurement isn't extruded into the 3D view, so it has no wall
                        to paint or hide — it reports its lengths and nothing more. */}
                    {!line && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenWallView({
                              measurementId: measurement.id,
                              measurementIndex: 0,
                              wallIndex: idx,
                              roomName: measurement.name || measurement.roomName || 'Room',
                              length: length || 3,
                              height: activeRoom?.wallHeight || 2.5,
                              start: point,
                              end: next,
                            })
                          }
                          disabled={!floorCalibration}
                          title={floorCalibration ? 'Open wall view to paint this wall' : 'Calibrate the floor view first'}
                          className="rounded bg-orange-100 p-1 text-orange-600 transition-colors hover:bg-orange-200 disabled:opacity-40 dark:bg-orange-900/30 dark:text-orange-400"
                        >
                          <Paintbrush className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleWallVisibility(measurement.id, idx)}
                          title={hidden ? 'Show wall in the 3D view' : 'Hide wall in the 3D view'}
                          className={`rounded p-1 transition-colors ${
                            hidden
                              ? 'bg-destructive/10 text-destructive hover:bg-destructive/20'
                              : 'bg-primary/10 text-primary hover:bg-primary/20'
                          }`}
                        >
                          {hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Points */}
        {Array.isArray(measurement.points) && (
          <div>
            <label className="mb-2 block text-sm font-medium">
              Points ({measurement.points.length})
            </label>
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {measurement.points.map((point, idx) => (
                <div
                  key={idx}
                  onMouseEnter={() => onHoverPoint(idx)}
                  onMouseLeave={() => onHoverPoint(null)}
                  className="flex items-center gap-2 rounded-md border border-input bg-background p-2 transition-colors hover:border-yellow-500"
                >
                  <span className="flex-1 font-mono text-xs">
                    Point {idx + 1}: ({Math.round(point.x)}, {Math.round(point.y)})
                  </span>
                  <button
                    type="button"
                    onClick={() => onAddPointAfter(measurement.id, idx)}
                    title="Add a point after this one"
                    className="rounded p-1 transition-colors hover:bg-primary/10 hover:text-primary"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePoint(measurement.id, idx)}
                    disabled={measurement.points.length <= minPoints}
                    title={
                      measurement.points.length <= minPoints
                        ? `A ${line ? 'path needs at least 2' : 'polygon needs at least 3'} points`
                        : 'Delete this point'
                    }
                    className="rounded p-1 transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </FloatingPanel>
  );
}

function Field({ label, hint, small = false, children }) {
  return (
    <div>
      <label className={`mb-1.5 block font-medium ${small ? 'text-xs' : 'text-sm'}`}>
        {label}
        {hint && <span className="ml-1 text-xs font-normal text-muted-foreground">({hint})</span>}
      </label>
      {children}
    </div>
  );
}

const TONE = {
  purple: 'bg-purple-50 border-purple-200 dark:bg-purple-900/20 dark:border-purple-800',
  orange: 'bg-orange-50 border-orange-200 dark:bg-orange-900/20 dark:border-orange-800',
};

function Section({ icon: Icon, title, tone, children }) {
  return (
    <div className={`space-y-3 rounded-lg border p-3 ${TONE[tone]}`}>
      <h4 className="flex items-center gap-2 text-sm font-medium">
        <Icon className="h-4 w-4" />
        {title}
      </h4>
      {children}
    </div>
  );
}

export { SlidersHorizontal };

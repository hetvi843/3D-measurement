// ASC 3D Takeoff — how a measurement is DRAWN (pure).
//
// Every visual decision about a measurement — its stroke, its shading, the colour of its label,
// and what that label says — lives here, and nowhere else. It was previously a stack of inline
// ternaries in MeasurementCanvas, which was fine while the canvas was the only thing that drew a
// measurement. It no longer is: the per-Space PDF export (TASK 1) draws the same measurements
// onto the same blueprint, and it has to produce the same picture.
//
// So this is the shared renderer's rulebook, not a second one. The canvas reads it, the PDF
// reads it, and a colour changed here changes both. Behaviour is unchanged from the inline
// version it replaces.
//
// Sizes are returned unscaled (in image pixels at 1:1). Callers divide by their own view scale,
// which is what keeps strokes and text a constant size on screen at any zoom — and, in the PDF,
// the same size relative to the drawing that the user saw while measuring.

import { elementOf } from './measurementElement.js';
import { isLine } from './measurementKind.js';

// The fixed colours of the overlay TYPES. These are not classifications — they are what the
// object IS (an exclusion, a tile marker, a placed product, a paint area) — so they are not
// palette entries and are not user-chosen.
const EXCLUSION = '#ef4444';
const TILE_MARKER = '#10b981';
const PRODUCT = '#8b5cf6';
const PAINT = '#ef4444';

/**
 * The measurement's on-canvas label: the user's name, else its building element type. An
 * unclassified, unnamed boundary shows nothing — never a hardcoded default.
 */
export function measurementLabel(measurement, element) {
  const m = measurement || {};
  const el = element || elementOf(m);
  return m.name || m.roomName || (m.buildingElementName ? el.name : '');
}

/**
 * Everything needed to draw one measurement.
 *
 * @param {object} measurement
 * @param {{ selected?: boolean }} opts
 * @returns {{
 *   element: object, isLine: boolean, label: string,
 *   strokeColor: string, fillColor: string|undefined, labelColor: string,
 *   strokeWidth: number, dashed: boolean,
 * }}
 */
export function measurementStyle(measurement, { selected = false } = {}) {
  const m = measurement || {};
  const element = elementOf(m);
  const line = isLine(m);
  const elementColor = element.color;
  const productColor = m.productColor || PRODUCT;
  const paintColor = m.paintColor || PAINT;

  const strokeColor = m.isExclusion
    ? EXCLUSION
    : m.isTileMarker
      ? TILE_MARKER
      : m.isProduct
        ? productColor
        : m.isPaint
          ? paintColor
          : elementColor;

  // Only a closed ring encloses an area to shade. `undefined` keeps an open path from painting a
  // phantom region between its two loose ends.
  const fillColor = line
    ? undefined
    : m.isExclusion
      ? selected
        ? 'rgba(239, 68, 68, 0.4)'
        : 'rgba(239, 68, 68, 0.2)'
      : m.isTileMarker
        ? selected
          ? 'rgba(16, 185, 129, 0.4)'
          : 'rgba(16, 185, 129, 0.2)'
        : m.isProduct
          ? selected
            ? `${productColor}66`
            : `${productColor}33`
          : m.isPaint
            ? selected
              ? `${paintColor}66`
              : `${paintColor}33`
            : selected
              ? `${elementColor}66`
              : `${elementColor}33`;

  // An exclusion's label stays in the element colour — the red shading already says "excluded".
  const labelColor = m.isTileMarker
    ? TILE_MARKER
    : m.isProduct
      ? productColor
      : m.isPaint
        ? paintColor
        : elementColor;

  return {
    element,
    isLine: line,
    label: measurementLabel(m, element),
    strokeColor,
    fillColor,
    labelColor,
    // A wall run is drawn heavier: it is a line, not the outline of a shape, so its stroke IS
    // the measurement and needs to read at a glance.
    strokeWidth: selected ? 4 : line ? 3 : 2,
    dashed: Boolean(m.isPaint),
  };
}

export default measurementStyle;

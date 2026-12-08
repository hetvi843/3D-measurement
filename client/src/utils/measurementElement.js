// ASC 3D Takeoff — resolve a measurement's building element (pure).
//
// A measurement stores its classification DENORMALIZED (buildingElementTypeId + name +
// classification + color) so rendering and export never need an async lookup and remain pure.
// The editor writes these from the configured Building Element Types. Older measurements
// (pre-unification) are handled gracefully: legacy `customCategory`/`categoryId`/`roomName`
// fall back to a readable label so nothing is ever lost.

import { isLine } from './measurementKind.js';
import { colorFields, colorNameOf } from './colorPalette.js';

export const UNCLASSIFIED = { id: 'unclassified', name: 'Unclassified', color: '#94a3b8', classification: null };

// The colour an UNCLASSIFIED length measurement falls back to. Area and Length used to share
// one neutral default, so a wall run and a space boundary on the same drawing were told apart
// only by their shape. Orange reads as a distinct object at a glance and does not collide with
// the meanings already spoken for: red = exclusion, green = tile, purple = product.
//
// This is a FALLBACK, not stored data: `m.color` always wins, so a colour the user picked (or
// one inherited from a Building Element Type) is never overridden, and no measurement is
// rewritten. Area's default is untouched.
export const LENGTH_COLOR = '#f97316'; // orange-500

// The default colour for a measurement that carries no colour of its own.
export function defaultColorFor(measurement) {
  return isLine(measurement) ? LENGTH_COLOR : UNCLASSIFIED.color;
}

// Humanize a legacy category id/code ("exterior_wall" / "exterior-wall" → "Exterior Wall")
// so measurements saved before the unified model still show a readable element name.
function humanizeLegacy(id) {
  if (!id || id === 'custom' || id === 'uncategorized') return null;
  return String(id)
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// Resolve { id, name, color, colorName, classification, subtype } for a measurement's building
// element. `color` stays the hex every renderer already draws with (unchanged); `colorName` is
// the palette name derived FROM that hex, so the export and the printed drawing always agree
// (TASK 2). Measurements saved before the palette existed still get a name this way.
export function elementOf(measurement) {
  const m = measurement || {};
  const name =
    m.buildingElementName ||
    m.customCategory || // legacy custom category
    humanizeLegacy(m.categoryId) || // legacy hardcoded category id
    null;
  const color = m.color || defaultColorFor(m);
  const colorName = colorNameOf(color, m.colorName);
  const classification = m.buildingElementClassification || null;
  const subtype = m.buildingElementSubtypeName || '';
  if (!name) return { ...UNCLASSIFIED, color, colorName, subtype };
  return {
    id: m.buildingElementTypeId || m.categoryId || name,
    name,
    color,
    colorName,
    classification,
    subtype,
  };
}

// The denormalized fields to stamp on a measurement when the user picks an element type.
// Selecting a type clears any previously-chosen subtype (subtypes are scoped to their type).
export function elementFields(type) {
  if (!type) {
    return {
      buildingElementTypeId: null,
      buildingElementName: null,
      buildingElementClassification: null,
      buildingElementSubtypeId: null,
      buildingElementSubtypeName: null,
    };
  }
  return {
    buildingElementTypeId: type.id,
    buildingElementName: type.name,
    buildingElementClassification: type.parentClassification || null,
    // Inheriting the element type's colour also inherits its palette identity, so a measurement
    // classified as "Door" carries the same colour NAME the export and the PDF legend print.
    ...colorFields(type.color || UNCLASSIFIED.color),
    buildingElementSubtypeId: null,
    buildingElementSubtypeName: null,
  };
}

// The denormalized fields to stamp when the user picks a subtype (under the current type).
export function subtypeFields(subtype) {
  return {
    buildingElementSubtypeId: subtype ? subtype.id : null,
    buildingElementSubtypeName: subtype ? subtype.name : null,
  };
}

export default elementOf;

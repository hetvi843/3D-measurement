// ASC 3D Takeoff — palette colour picker (TASK 2).
//
// The ONE control for choosing a colour anywhere in the app. It offers the approved palette and
// nothing else — there is no free hex entry — so every colour in the system has a name that the
// exports and the printed drawings can both use.
//
// A value that isn't a palette colour (a project saved before the palette existed) still renders:
// the nearest entry is shown as selected and the actual stored colour is shown beside it, so
// nothing looks broken and the first edit migrates it onto the palette.

import React from 'react';
import { Check } from 'lucide-react';
import { PALETTE, matchPaletteColor, isHexColor } from '../../utils/colorPalette';

export default function ColorPicker({ value, onChange, id, size = 'md' }) {
  const selected = matchPaletteColor(value);
  const swatch = size === 'sm' ? 'h-6 w-6' : 'h-7 w-7';
  // A legacy colour that isn't itself a palette hex — worth showing so the user can see what the
  // measurement is currently drawn in before they change it.
  const legacy = isHexColor(value) && selected && value.trim().toLowerCase() !== selected.hex;

  return (
    <div id={id}>
      <div className="flex flex-wrap gap-1.5">
        {PALETTE.map((c) => {
          const isSelected = selected?.id === c.id && !legacy;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onChange(c)}
              title={c.name}
              aria-label={c.name}
              aria-pressed={isSelected}
              className={`flex ${swatch} items-center justify-center rounded border border-black/10 transition-transform hover:scale-110 ${
                isSelected ? 'ring-2 ring-primary ring-offset-1' : ''
              }`}
              style={{ backgroundColor: c.hex }}
            >
              {isSelected && <Check className="h-3.5 w-3.5 text-white drop-shadow" />}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {legacy ? (
          <>
            <span
              className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-black/10 align-middle"
              style={{ backgroundColor: value }}
            />
            Custom colour from an earlier version — exports as {selected.name}. Pick a palette
            colour to update it.
          </>
        ) : (
          selected?.name || 'No colour selected'
        )}
      </p>
    </div>
  );
}

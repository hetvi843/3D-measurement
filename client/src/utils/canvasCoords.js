// ASC 3D Takeoff — canvas coordinate helpers (Sprint 2, Tasks 5/6).
//
// The measurement canvas positions every shape in IMAGE-pixel space, while the Konva Stage
// applies a pan (`stagePos`) + zoom (`scale`). These pure helpers are the single, tested
// conversion between screen/absolute space and image space, plus the boundary-resize maths.
// Centralising them removes the ad-hoc `(pos.x - stagePos.x) / scale` sprinkled through the
// canvas (the source of subtle drag "offset after release" bugs) and makes the behaviour
// unit-testable at any zoom level.

// Absolute/screen point → image-space point.
export function screenToImage(pos, stagePos, scale) {
  const s = scale || 1;
  return { x: (pos.x - stagePos.x) / s, y: (pos.y - stagePos.y) / s };
}

// Image-space point → absolute/screen point (inverse of screenToImage).
export function imageToScreen(pt, stagePos, scale) {
  const s = scale || 1;
  return { x: pt.x * s + stagePos.x, y: pt.y * s + stagePos.y };
}

// Normalise a possibly-inverted rect (negative width/height) to origin + positive size.
export function normalizeRect(rect) {
  const x = rect.width < 0 ? rect.x + rect.width : rect.x;
  const y = rect.height < 0 ? rect.y + rect.height : rect.y;
  return { x, y, width: Math.abs(rect.width), height: Math.abs(rect.height) };
}

// The four resize handles of a rectangle boundary, in image space.
export const RECT_HANDLES = ['nw', 'ne', 'se', 'sw'];

// Handle position (image space) for a given corner of a boundary rect.
export function handlePoint(boundary, corner) {
  const { x, y, width, height } = boundary;
  switch (corner) {
    case 'nw': return { x, y };
    case 'ne': return { x: x + width, y };
    case 'se': return { x: x + width, y: y + height };
    case 'sw': return { x, y: y + height };
    default: return { x, y };
  }
}

// Resize a boundary by moving one corner to `img` (image-space), keeping the OPPOSITE corner
// fixed. Enforces a minimum size and normalises if the drag crosses the opposite edge, so the
// rect never inverts or collapses. Returns a fresh { x, y, width, height }.
export function resizeRect(boundary, corner, img, minSize = 8) {
  const left = boundary.x;
  const top = boundary.y;
  const right = boundary.x + boundary.width;
  const bottom = boundary.y + boundary.height;

  let l = left;
  let t = top;
  let r = right;
  let b = bottom;

  if (corner === 'nw') { l = img.x; t = img.y; }
  else if (corner === 'ne') { r = img.x; t = img.y; }
  else if (corner === 'se') { r = img.x; b = img.y; }
  else if (corner === 'sw') { l = img.x; b = img.y; }

  const rect = normalizeRect({ x: l, y: t, width: r - l, height: b - t });
  rect.width = Math.max(minSize, rect.width);
  rect.height = Math.max(minSize, rect.height);
  return rect;
}

// ASC 3D Takeoff — per-segment length labels (Konva).
//
// Drawn at each segment's midpoint and rotated to lie along it. Derived from `points` on every
// render, so a vertex drag repositions and recomputes every label automatically — there is no
// cached label state that could go stale. Used for BOTH the path being drawn and the finished
// measurement, so the number the user sees while drawing is the number they get.
//
// It now also draws the per-Space PDF (TASK 1): the export renders the same component onto the
// same blueprint, so a printed drawing carries exactly the annotations the Takeoff view showed —
// there is no second implementation to drift.
//
// Uncalibrated pages have no metres to show, so it renders nothing.

import React from 'react';
import { Text } from 'react-konva';
import { segmentLengthsM, distance as pointDistance } from '../../utils/geometry';
import { formatDistance } from '../../utils/units';

export default function SegmentLabels({ points, meterPerPixel, closed, scale, areaUnit, color }) {
  if (!meterPerPixel || !points || points.length < 2) return null;
  const lengths = segmentLengthsM(points, meterPerPixel, closed);

  return (
    <>
      {lengths.map((lengthM, i) => {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        // Skip labels for segments too short to read at the current zoom — the label would be
        // wider than the wall it describes and just add noise.
        if (pointDistance(a, b) * scale < 34) return null;

        // Keep text upright: a segment running right-to-left would otherwise read upside down.
        let angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        if (angle > 90 || angle < -90) angle += 180;

        const text = formatDistance(lengthM, areaUnit);
        return (
          <Text
            key={`seg-${i}`}
            x={(a.x + b.x) / 2}
            y={(a.y + b.y) / 2}
            text={text}
            fontSize={11 / scale}
            fill={color}
            fontStyle="bold"
            rotation={angle}
            // Sit the label just off the segment rather than straddling it, so the line it
            // measures stays readable underneath.
            offsetY={7 / scale}
            align="center"
            // Centre the label on the midpoint. Approximates the text width from its character
            // count — the same approach the existing name labels use.
            offsetX={(text.length * 5.5) / 2 / scale}
            listening={false}
          />
        );
      })}
    </>
  );
}

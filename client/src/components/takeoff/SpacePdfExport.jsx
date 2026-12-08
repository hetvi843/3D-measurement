// ASC 3D Takeoff — per-Space blueprint PDF (TASK 1).
//
// Prints the drawing a Space was measured on, with that Space's measurement overlays on top —
// one page per Space, in the Space's own colours, carrying the same labels and per-segment
// lengths the Takeoff view shows.
//
// It is NOT a second renderer. The page is drawn by the same Konva scene graph the canvas uses,
// through the same shared pieces:
//   • utils/measurementStyle — the stroke / shading / label rules (one rulebook, two callers)
//   • takeoff/SegmentLabels  — the per-segment length annotations, the same component
//   • utils/measurementExport — the element grouping and quantities, the same model the CSV uses
//   • utils/colorPalette      — the colour NAMES, so the legend matches the spreadsheet exactly
// What is deliberately left out is editing UI: vertex handles and hover states are affordances of
// the tool, not part of the drawing.
//
// The stage is mounted off-screen at the blueprint's own resolution (capped), so the geometry is
// rasterized at its true scale and position — nothing is re-projected, so nothing can shift.
// jsPDF then places that image on the page, reusing the export engine the Reports module already
// ships (utils/reportExport). One space per page keeps a single file per run; exporting one space
// simply produces a one-page file.

import React, { useEffect, useRef, useState } from 'react';
import { Stage, Layer, Image as KonvaImage, Line, Text } from 'react-konva';
import { jsPDF } from 'jspdf';
import SegmentLabels from './SegmentLabels';
import { measurementStyle } from '../../utils/measurementStyle';
import { isClosed, isLine } from '../../utils/measurementKind';
import { pathLengthM } from '../../utils/geometry';
import { buildDetailedExport } from '../../utils/measurementExport';
import { formatArea, formatDistance } from '../../utils/units';

export { printableSpaces, spaceMeasurements } from '../../utils/spacePdf';

// Cap the rasterized drawing so a 6000px architectural scan doesn't blow up memory or the PDF.
// Well above what an A4 page can resolve, so the print is never the limiting factor.
const MAX_RASTER_PX = 2400;

const PAGE_MARGIN = 32; // pt

const loadImage = (src) =>
  new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

/**
 * Off-screen Konva stage rendering ONE Space's blueprint + its own measurements.
 *
 * `scale` shrinks an oversized blueprint to the raster cap. Text and stroke sizes are divided by
 * it exactly as the live canvas divides by its zoom, so the annotations keep the same size
 * relative to the drawing that the user saw while measuring.
 */
function SpaceStage({ stageRef, image, measurements, calibration, scale, areaUnit }) {
  const mpp = calibration?.mmPerPixel ? calibration.mmPerPixel / 1000 : null;

  return (
    <Stage
      ref={stageRef}
      width={Math.round(image.width * scale)}
      height={Math.round(image.height * scale)}
      scaleX={scale}
      scaleY={scale}
      listening={false}
    >
      <Layer listening={false}>
        <KonvaImage image={image} listening={false} />

        {measurements.map((measurement) => {
          const style = measurementStyle(measurement);
          const line = isLine(measurement);
          const points = measurement.points;
          const centerX = points.reduce((sum, p) => sum + p.x, 0) / points.length;
          const centerY = points.reduce((sum, p) => sum + p.y, 0) / points.length;
          const totalLengthM = mpp ? pathLengthM(points, mpp, isClosed(measurement)) : 0;

          return (
            <React.Fragment key={measurement.id}>
              <Line
                points={points.flatMap((p) => [p.x, p.y])}
                closed={!line}
                stroke={style.strokeColor}
                strokeWidth={style.strokeWidth / scale}
                lineCap={line ? 'round' : undefined}
                lineJoin={line ? 'round' : undefined}
                fill={style.fillColor}
                dash={style.dashed ? [6 / scale, 4 / scale] : undefined}
                listening={false}
              />

              {style.label && (
                <Text
                  x={centerX}
                  y={centerY}
                  text={style.label}
                  fontSize={14 / scale}
                  fill={style.labelColor}
                  fontStyle="bold"
                  align="center"
                  verticalAlign="middle"
                  offsetX={(style.label.length * 3.5) / scale}
                  listening={false}
                />
              )}

              {/* Every measurement's sides are labelled on the print — on screen a space shows
                  them only while selected, but a printed drawing has no selection, and the side
                  lengths are the point of handing it to someone. */}
              <SegmentLabels
                points={points}
                meterPerPixel={mpp}
                closed={isClosed(measurement)}
                scale={scale}
                areaUnit={areaUnit}
                color={style.labelColor}
              />

              {line && mpp > 0 && (
                <Text
                  x={points[points.length - 1].x + 10 / scale}
                  y={points[points.length - 1].y + 10 / scale}
                  text={`Σ ${formatDistance(totalLengthM, areaUnit)}`}
                  fontSize={13 / scale}
                  fill={style.labelColor}
                  fontStyle="bold"
                  listening={false}
                />
              )}
            </React.Fragment>
          );
        })}
      </Layer>
    </Stage>
  );
}

// --- PDF page composition ----------------------------------------------------

const hexToRgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

/**
 * One page: a heading, a legend naming every building element on this Space in its printed
 * colour (with the quantity), then the rasterized drawing fitted to the remaining space.
 *
 * The legend's colour names come from the shared palette, so a row in the measurements
 * spreadsheet ("Orange") names the same thing the reader sees on this page.
 */
function addSpacePage(pdfRef, { space, projectName, dataUrl, imageSize, areaUnit, is3D, volumeHeight }) {
  // Each page takes the orientation of its own drawing — a wide site plan and a tall elevation
  // both print the right way up in the same file. The first page IS the document, so it is
  // created rather than appended (jsPDF always ships with page 1 already open).
  const orientation = imageSize.width >= imageSize.height ? 'landscape' : 'portrait';
  if (!pdfRef.current) pdfRef.current = new jsPDF({ unit: 'pt', format: 'a4', orientation });
  else pdfRef.current.addPage('a4', orientation);
  const pdf = pdfRef.current;

  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  let y = PAGE_MARGIN;

  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.text(space.room.name || 'Space', PAGE_MARGIN, y);
  y += 14;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  const sub = [projectName, space.page?.name || (space.page ? `Page ${space.page.pageNum}` : 'No blueprint page')]
    .filter(Boolean)
    .join('  ·  ');
  pdf.text(sub, PAGE_MARGIN, y);
  y += 14;

  // Legend — the same element grouping and quantities the detailed CSV exports.
  const { groups } = buildDetailedExport([space.room], { is3D, defaultHeight: volumeHeight });
  pdf.setFontSize(8.5);
  for (const g of groups) {
    const [r, gr, b] = hexToRgb(g.color);
    pdf.setFillColor(r, gr, b);
    pdf.rect(PAGE_MARGIN, y - 6, 7, 7, 'F');
    pdf.setTextColor(15, 23, 42);
    const quantity = g.subtotal.lineCount === g.subtotal.count
      ? formatDistance(g.subtotal.lineLength, areaUnit)
      : formatArea(g.subtotal.area, areaUnit);
    pdf.text(`${g.elementName} — ${g.colorName} · ${g.subtotal.count} · ${quantity}`, PAGE_MARGIN + 11, y);
    y += 11;
  }
  y += 4;

  if (!dataUrl) {
    pdf.setTextColor(148, 163, 184);
    pdf.setFontSize(10);
    pdf.text('The blueprint page for this Space is not available.', PAGE_MARGIN, y + 10);
    return;
  }

  // Fit the drawing into what is left of the page, preserving its aspect ratio so the geometry
  // keeps its proportions (and therefore its scale relative to the blueprint).
  const availW = pageW - PAGE_MARGIN * 2;
  const availH = pageH - y - PAGE_MARGIN;
  const fit = Math.min(availW / imageSize.width, availH / imageSize.height);
  const drawW = imageSize.width * fit;
  const drawH = imageSize.height * fit;
  pdf.addImage(dataUrl, 'PNG', PAGE_MARGIN + (availW - drawW) / 2, y, drawW, drawH);
}

// --- the exporter ------------------------------------------------------------

/**
 * Renders each queued Space off-screen, one at a time, and assembles the PDF.
 *
 * `job` is `{ spaces, filename }` (null when idle). Each rendered Space is captured in an effect
 * that runs after React has committed its stage, then the index advances — so the whole run is a
 * plain, observable state machine rather than a pile of nested callbacks.
 */
export default function SpacePdfExport({ job, projectName, areaUnit, is3D, volumeHeight, onProgress, onDone }) {
  const stageRef = useRef(null);
  const pdfRef = useRef(null);
  const [run, setRun] = useState(null); // { spaces, images, index }

  // Preload every blueprint up front so the capture loop below has no async step in it.
  useEffect(() => {
    if (!job) {
      setRun(null);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      const images = await Promise.all(job.spaces.map((s) => loadImage(s.page?.fullImage)));
      if (cancelled) return;
      pdfRef.current = null; // built on the first page, with that page's orientation
      setRun({ spaces: job.spaces, images, index: 0 });
    })();
    return () => {
      cancelled = true;
    };
  }, [job]);

  // Capture the currently-mounted Space, add its page, then advance.
  useEffect(() => {
    if (!run || !job) return;
    const { spaces, images, index } = run;
    if (index >= spaces.length) {
      if (pdfRef.current) pdfRef.current.save(job.filename);
      pdfRef.current = null;
      setRun(null);
      onDone?.(spaces.length);
      return;
    }
    const space = spaces[index];
    const image = images[index];
    let dataUrl = null;
    let imageSize = { width: 1, height: 1 };
    if (image && stageRef.current) {
      dataUrl = stageRef.current.toDataURL({ pixelRatio: 1 });
      imageSize = { width: stageRef.current.width(), height: stageRef.current.height() };
    }
    addSpacePage(pdfRef, { space, projectName, dataUrl, imageSize, areaUnit, is3D, volumeHeight });
    onProgress?.(index + 1, spaces.length);
    setRun((r) => (r ? { ...r, index: r.index + 1 } : r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  if (!run) return null;
  const space = run.spaces[run.index];
  const image = run.images[run.index];
  if (!space || !image) return null;

  const scale = Math.min(1, MAX_RASTER_PX / Math.max(image.width, image.height));

  return (
    // Off-screen, not display:none — a hidden element has no layout and Konva would size the
    // stage to nothing.
    <div style={{ position: 'fixed', left: -100000, top: 0, pointerEvents: 'none' }} aria-hidden>
      <SpaceStage
        stageRef={stageRef}
        image={image}
        measurements={space.measurements}
        calibration={space.room?.calibration?.floor}
        scale={scale}
        areaUnit={areaUnit}
      />
    </div>
  );
}

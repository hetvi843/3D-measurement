import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Stage, Layer, Image as KonvaImage, Line, Circle, Rect, Text, Group } from 'react-konva';
import ResponsiveSidePanel from './ui/ResponsiveSidePanel';
import {
  Square,
  Pentagon,
  Minus,
  Plus,
  MousePointer,
  Move,
  Ruler,
  Undo,
  Redo,
  Save,
  Trash2,
  ZoomIn,
  ZoomOut,
  Box,
  Shapes,
  Hexagon,
  MapPin,
  Sparkles,
  Eye,
  EyeOff,
  Package,
  Paintbrush,
  Grid3X3,
  PanelTop,
  Magnet,
  Spline,
  Check,
} from 'lucide-react';
import useStore from '../store/useStore';
import { calculateArea, calculateDistance } from '../utils/calculations';
import {
  findSnap,
  roundPoint,
  dedupeConsecutive,
  isSelfIntersecting,
  pathLengthM,
  edgeCount,
  joinOpenPaths,
  postProcessDetectedPolygons,
  closestPointOnSegment,
  distance as pointDistance,
} from '../utils/geometry';
import { POLYLINE, isLine, isClosed, toSnapSource } from '../utils/measurementKind';
import { formatDistance } from '../utils/units';
import { screenToImage, resizeRect, handlePoint, RECT_HANDLES } from '../utils/canvasCoords';
import { uid } from '../utils/uid';
import { elementOf, elementFields, subtypeFields, LENGTH_COLOR } from '../utils/measurementElement';
import { measurementStyle } from '../utils/measurementStyle';
import { resolveModifier } from '../utils/measurementModifier';
import useBuildingElementTypes from '../hooks/useBuildingElementTypes';
import CalibrationPanel from './CalibrationPanel';
import TileSettingsPanel from './TileSettingsPanel';
import ThreeViewer from './ThreeViewer';
import CalibrationDialog from './takeoff/CalibrationDialog';
import MeasurementModeSelector, { toolFitsMode } from './takeoff/MeasurementModeSelector';
import MeasurementSummary from './takeoff/MeasurementSummary';
import MeasurementList from './takeoff/MeasurementList';
import SegmentLabels from './takeoff/SegmentLabels';
import Inspector from './takeoff/Inspector';
import AiAssistPanel from './takeoff/AiAssistPanel';
import useAiAssist from '../hooks/useAiAssist';
import { assetsApi } from '../services/resources';
import { useToast } from '../context/ToastContext';
import {
  roomView,
  measurementsKey,
  calibrationKey,
  shouldAdoptRoomState,
  adoptionResetsHistory,
  NOTHING_WRITTEN,
} from '../utils/roomSync';

const MeasurementCanvas = ({ activeDrawing = null }) => {
  const { projectId, activeRoomId, rooms, pdfPages, updateRoom, measurementTool, setMeasurementTool, blueprintBoundary, setBlueprintBoundary, products, activeProductId, measurementMode, setMeasurementMode, volumeHeight, setVolumeHeight, paintSettings, setPaintSettings, roofingSettings, setRoofingSettings, modifiers, setModifier, projectName, areaUnit, setAreaUnit } = useStore();
  const toast = useToast();
  const [creatingAsset, setCreatingAsset] = useState(false);
  const isTileMode = measurementMode === 'tile';
  const activeRoom = rooms.find((r) => r.id === activeRoomId);
  // The configurable Building ontology (Category → Element Type → Subtype), shared with Asset
  // Configuration — loaded from the API, never hardcoded.
  const { types: elementTypes, subtypesFor } = useBuildingElementTypes();
  // AI Assist (TASKS 9/14/15): the review panel, and which proposal is highlighted on the canvas.
  // Proposals are an OVERLAY — they are not measurements and are not in `measurements` until the
  // user approves one.
  const [aiOpen, setAiOpen] = useState(false);
  const [selectedProposalId, setSelectedProposalId] = useState(null);
  const [viewMode, setViewMode] = useState('floor'); // 'floor' | 'elevation' | '3d' | 'wall'
  const [selectedWallIndex, setSelectedWallIndex] = useState(null); // For wall view mode
  const [selectedWallData, setSelectedWallData] = useState(null); // Wall dimensions for wall view
  
  // Wall element selection/drag/resize state
  const [selectedWallElement, setSelectedWallElement] = useState(null);
  const [isDraggingElement, setIsDraggingElement] = useState(false);
  const [isResizingElement, setIsResizingElement] = useState(false);
  const [resizeHandle, setResizeHandle] = useState(null);
  const [elementDragStart, setElementDragStart] = useState(null);
  
  const currentPageId = viewMode === 'floor' ? activeRoom?.floorPageId : activeRoom?.elevationPageId;
  const currentPage = pdfPages.find((p) => p.id === currentPageId);

  // What a measurement WITHOUT its own override inherits (Tasks 6/7). Resolved through the same
  // shared module the export uses, against an empty measurement, so the Inspector can name the
  // modifier the user is about to override instead of leaving them to guess.
  const inheritedModifier = useMemo(
    () =>
      resolveModifier(null, {
        mode: measurementMode,
        modifiers,
        roofingSettings,
        tileSettings: activeRoom?.tileSettings,
      }),
    [measurementMode, modifiers, roofingSettings, activeRoom?.tileSettings]
  );

  const [image, setImage] = useState(null);
  const [scale, setScale] = useState(1);
  const [stagePos, setStagePos] = useState({ x: 0, y: 0 });
  const [measurements, setMeasurements] = useState([]);
  const [currentShape, setCurrentShape] = useState(null);
  const [calibrationData, setCalibrationData] = useState(null);
  // Pending calibration: after the user draws the 2-point line we open a dialog to capture
  // the real-world length + unit (replaces the old blocking prompt()).
  const [pendingCalibration, setPendingCalibration] = useState(null); // { pixelDistance, line }
  const [history, setHistory] = useState([]);
  const [historyStep, setHistoryStep] = useState(0);
  const [selectedMeasurementId, setSelectedMeasurementId] = useState(null);
  const [isDraggingPoint, setIsDraggingPoint] = useState(false);
  const [isDraggingGroup, setIsDraggingGroup] = useState(false);
  // Blueprint-boundary editing (Task 5): move/resize the saved boundary. While a boundary
  // handle or its body is being dragged we block the stage pan so the two don't fight.
  const [isDraggingBoundary, setIsDraggingBoundary] = useState(false);
  const [dragStartPos, setDragStartPos] = useState(null);
  const [hoveredWallIndex, setHoveredWallIndex] = useState(null);
  const [hoveredPointIndex, setHoveredPointIndex] = useState(null);

  // Snapping (Sprint 2): endpoint / edge / intersection object snaps. On by default; the
  // live indicator shows where the next point will land.
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapSettings, setSnapSettings] = useState({ endpoint: true, edge: true, intersection: true });
  const [snapIndicator, setSnapIndicator] = useState(null); // { x, y, type } in image space

  // Right-click context menu for a polygon: { measurementId, screenX, screenY }.
  const [contextMenu, setContextMenu] = useState(null);

  const stageRef = useRef(null);
  const containerRef = useRef(null);
  // The AI Assist state, readable from callbacks defined ABOVE it. A ref, not a dependency, so
  // "focus this proposal" does not have to be redefined every time the review queue changes.
  const assistRef = useRef(null);

  const selectedMeasurement = measurements.find(m => m.id === selectedMeasurementId);
  const activeProduct = products.find(p => p.id === activeProductId);

  // --- snapping helpers (image-space) ---------------------------------------
  // Snap tolerance is defined in SCREEN pixels and converted to image space so it stays a
  // constant on-screen distance at any zoom (a key accuracy fix — the old close threshold was
  // a fixed image-space value that snapped prematurely when zoomed out).
  const snapTolerance = () => 12 / scale;

  // An AI proposal's ring in image space. Proposal geometry is normalized 0..1 (the same
  // mapping the overlay renders with), so it lands exactly where the user sees it.
  const proposalImagePoints = (proposal) => {
    if (!image || !proposal?.points) return [];
    return proposal.points.map((pt) => ({ x: pt.x * image.width, y: pt.y * image.height }));
  };

  // Everything the user can snap TO, in image space. Both closed rings and open paths are
  // sources (a wall corner is a corner whichever kind of measurement drew it), each tagged with
  // whether its vertex list wraps so an open path never offers a phantom closing edge.
  // AI proposals are included while the review panel is showing them: they are detected
  // geometry the user can trace against before deciding to approve.
  const snapSources = (excludeId = null) => {
    const sources = measurements
      .filter((m) => m.id !== excludeId && m.points?.length >= 2)
      .map(toSnapSource);
    for (const p of aiOpen ? assist?.proposals || [] : []) {
      const pts = proposalImagePoints(p);
      if (pts.length >= 2) sources.push({ points: pts, closed: true });
    }
    return sources;
  };

  const snapImagePoint = (point, excludeId = null) => {
    if (!snapEnabled) return { x: point.x, y: point.y };
    const snap = findSnap(point, snapSources(excludeId), snapTolerance(), snapSettings);
    return snap ? snap.point : { x: point.x, y: point.y };
  };
  const updateSnapIndicator = (point, excludeId = null) => {
    if (!snapEnabled) {
      if (snapIndicator) setSnapIndicator(null);
      return;
    }
    const snap = findSnap(point, snapSources(excludeId), snapTolerance(), snapSettings);
    setSnapIndicator(snap ? { x: snap.point.x, y: snap.point.y, type: snap.type } : null);
  };

  // Load image
  useEffect(() => {
    if (!currentPage?.fullImage) return;

    const img = new window.Image();
    img.src = currentPage.fullImage;
    img.onload = () => {
      setImage(img);
      
      // Fit to container
      if (containerRef.current) {
        const containerWidth = containerRef.current.offsetWidth;
        const containerHeight = containerRef.current.offsetHeight;
        const scaleX = containerWidth / img.width;
        const scaleY = containerHeight / img.height;
        const newScale = Math.min(scaleX, scaleY) * 0.9;
        setScale(newScale);
        setStagePos({
          x: (containerWidth - img.width * newScale) / 2,
          y: (containerHeight - img.height * newScale) / 2,
        });
      }
    };
  }, [currentPage]);

  // --- store ⇄ canvas reconciliation ---------------------------------------
  //
  // The store's state for THIS room+view. These are stable references: `updateRoom` only
  // replaces them when their contents actually change.
  const stored = roomView(activeRoom, viewMode);

  // The exact references this canvas last committed to the store. An adoption effect has to be
  // able to tell its OWN write echoing back (reference-identical) from a real external change —
  // otherwise every keystroke round-trips through the store and resets the canvas, which is
  // precisely why the Inspector used to vanish on the first character typed into Name. See
  // utils/roomSync.js for the full root-cause note.
  const lastWrittenRef = useRef(NOTHING_WRITTEN);

  /**
   * The ONE place this component writes a room. Every writer goes through it, so `lastWrittenRef`
   * can never drift out of step with what is actually in the store.
   */
  const commitRoom = (patch) => {
    if (!activeRoomId) return;
    const next = { ...lastWrittenRef.current };
    if (patch.measurements !== undefined) next.measurements = patch.measurements;
    if (patch.calibration !== undefined) next.calibration = patch.calibration;
    lastWrittenRef.current = next;

    const roomPatch = {};
    if (patch.measurements !== undefined) {
      roomPatch.measurements = { ...activeRoom?.measurements, [measurementsKey(viewMode)]: patch.measurements };
      roomPatch[viewMode === 'floor' ? 'floorArea' : 'wallArea'] = patch.totalArea ?? 0;
    }
    if (patch.calibration !== undefined) {
      roomPatch.calibration = { ...activeRoom?.calibration, [calibrationKey(viewMode)]: patch.calibration ?? null };
    }
    updateRoom(activeRoomId, roomPatch);
  };

  // Switching room or view is the ONLY thing that discards the canvas' transient state. It is
  // keyed on the room's ID, not on the room OBJECT — the object's identity changes on every save.
  useEffect(() => {
    setSelectedMeasurementId(null);
    setContextMenu(null);
    setCurrentShape(null);
    setSnapIndicator(null);
    lastWrittenRef.current = NOTHING_WRITTEN;
  }, [activeRoomId, viewMode]);

  // Adopt the store's state when it changed for a reason that ISN'T us: the first load of a room,
  // a room/view switch, or useTakeoffSync restoring the drawing from the server.
  useEffect(() => {
    if (!shouldAdoptRoomState(stored, lastWrittenRef.current)) return;

    const savedMeasurements = stored.measurements || [];
    const savedCalibration = stored.calibration ?? null;

    setMeasurements(savedMeasurements);
    setCalibrationData(savedCalibration);

    // A calibration-only change leaves every measurement intact, so it must NOT wipe the undo
    // history — recalibration is itself undoable, and applyCalibration pushes its own entry.
    if (adoptionResetsHistory(stored, lastWrittenRef.current)) {
      setHistory([{ measurements: savedMeasurements, calibration: savedCalibration }]);
      setHistoryStep(0);
    }

    lastWrittenRef.current = { measurements: stored.measurements, calibration: stored.calibration };
  }, [stored?.measurements, stored?.calibration]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleStageClick = (e) => {
    if (!image) return;

    const stage = e.target.getStage();
    const pointerPos = stage.getPointerPosition();
    const x = (pointerPos.x - stagePos.x) / scale;
    const y = (pointerPos.y - stagePos.y) / scale;

    if (measurementTool === 'calibration') {
      handleCalibrationClick({ x, y });
    } else if (
      measurementTool === 'polygon' ||
      measurementTool === 'tilepolygon' ||
      measurementTool === 'exclusion' ||
      measurementTool === 'line'
    ) {
      handlePolygonClick({ x, y });
    }
  };

  // Double-click finishes an open path — the standard "click, click, click, finish" gesture.
  // Konva fires the click for the second tap first, so the final vertex is already placed.
  const handleStageDblClick = () => {
    if (measurementTool === 'line' && currentShape?.isLine) finalizeLine();
  };

  const handleStageMouseDown = (e) => {
    if (measurementTool === 'select') {
      const clickedOnEmpty = e.target === e.target.getStage();
      if (!clickedOnEmpty) return;
      
      const stage = e.target.getStage();
      setStagePos({
        isDragging: true,
        x: stagePos.x,
        y: stagePos.y,
      });
    } else if (measurementTool === 'rectangle' || measurementTool === 'tilemarker') {
      if (!image) return;
      const stage = e.target.getStage();
      const pointerPos = stage.getPointerPosition();
      const x = (pointerPos.x - stagePos.x) / scale;
      const y = (pointerPos.y - stagePos.y) / scale;
      handleRectangleClick({ x, y });
    } else if (measurementTool === 'blueprintarea') {
      if (!image) return;
      const stage = e.target.getStage();
      const pointerPos = stage.getPointerPosition();
      const x = (pointerPos.x - stagePos.x) / scale;
      const y = (pointerPos.y - stagePos.y) / scale;
      handleBlueprintAreaClick({ x, y });
    } else if (measurementTool === 'product') {
      if (!image) return;
      if (!activeProductId) {
        alert('Please select a product from the Products tab first');
        return;
      }
      const stage = e.target.getStage();
      const pointerPos = stage.getPointerPosition();
      const x = (pointerPos.x - stagePos.x) / scale;
      const y = (pointerPos.y - stagePos.y) / scale;
      handleProductClick({ x, y });
    } else if (measurementTool === 'paint') {
      if (!image) return;
      const stage = e.target.getStage();
      const pointerPos = stage.getPointerPosition();
      const x = (pointerPos.x - stagePos.x) / scale;
      const y = (pointerPos.y - stagePos.y) / scale;
      handlePaintClick({ x, y });
    }
  };

  const handleStageMouseUp = () => {
    if (measurementTool === 'rectangle' || measurementTool === 'tilemarker') {
      handleRectangleComplete();
    } else if (measurementTool === 'blueprintarea') {
      handleBlueprintAreaComplete();
    } else if (measurementTool === 'paint') {
      handlePaintComplete();
    }
  };

  const handleWheel = (e) => {
    e.evt.preventDefault();
    const scaleBy = 1.05;
    const stage = e.target.getStage();
    const oldScale = stage.scaleX();
    const pointer = stage.getPointerPosition();

    const mousePointTo = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale,
    };

    const newScale = e.evt.deltaY > 0 ? oldScale / scaleBy : oldScale * scaleBy;
    const clampedScale = Math.max(0.1, Math.min(5, newScale));

    setScale(clampedScale);
    setStagePos({
      x: pointer.x - mousePointTo.x * clampedScale,
      y: pointer.y - mousePointTo.y * clampedScale,
    });
  };

  const handleCalibrationClick = (point) => {
    if (!currentShape) {
      setCurrentShape({ type: 'calibration', points: [point] });
    } else if (currentShape.points.length === 1) {
      const finalShape = { ...currentShape, points: [...currentShape.points, point] };
      setCurrentShape(finalShape);

      // Open the calibration dialog to capture the real-world length + unit. Normalizing to
      // millimetres there (via the units util) is what makes the scale — and every derived
      // area — accurate regardless of the unit the user works in.
      const pixelDistance = calculateDistance(finalShape.points[0], finalShape.points[1]);
      if (pixelDistance < 1) {
        // Degenerate line (double-click same spot) — ignore and reset.
        setCurrentShape(null);
        setMeasurementTool('select');
        return;
      }
      setPendingCalibration({ pixelDistance, line: finalShape.points });
    }
  };

  // Live preview of the calibration line as the user moves toward the second point.
  const handleCalibrationMove = (e) => {
    if (!currentShape || currentShape.type !== 'calibration' || currentShape.points.length !== 1) return;
    const stage = e.target.getStage();
    const pointerPos = stage.getPointerPosition();
    const x = (pointerPos.x - stagePos.x) / scale;
    const y = (pointerPos.y - stagePos.y) / scale;
    setCurrentShape({ ...currentShape, previewPoint: { x, y } });
  };

  // Pending-apply after calibration is recomputed also gets pushed onto the undo history so a
  // recalibration can be undone (Sprint 1).

  // Confirm the calibration dialog: realWorldMM is already normalized to millimetres.
  const applyCalibration = (realWorldMM, unit) => {
    if (!pendingCalibration) return;
    const { pixelDistance, line } = pendingCalibration;
    const mmPerPixel = realWorldMM / pixelDistance;
    const newCalibration = {
      pixelDistance,
      realWorldMM,
      mmPerPixel,
      unit,
      line,
    };
    setCalibrationData(newCalibration);
    commitRoom({ calibration: newCalibration });
    // Snapshot calibration into undo history (recalibration is undoable). Existing
    // measurements are untouched, so their areas simply recompute against the new scale.
    addToHistory(measurements, newCalibration);
    setPendingCalibration(null);
    setCurrentShape(null);
    setMeasurementTool('select');
  };

  const cancelCalibration = () => {
    setPendingCalibration(null);
    setCurrentShape(null);
    setMeasurementTool('select');
  };

  const handleBlueprintAreaClick = (point) => {
    if (!currentShape) {
      setCurrentShape({ 
        type: 'blueprintarea', 
        start: point
      });
    }
  };

  const handleBlueprintAreaMove = (e) => {
    if (!currentShape || currentShape.type !== 'blueprintarea') return;

    const stage = e.target.getStage();
    const pointerPos = stage.getPointerPosition();
    const x = (pointerPos.x - stagePos.x) / scale;
    const y = (pointerPos.y - stagePos.y) / scale;

    setCurrentShape({ ...currentShape, end: { x, y } });
  };

  const handleBlueprintAreaComplete = () => {
    if (!currentShape || !currentShape.end) return;

    const { start, end } = currentShape;
    const boundary = {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y)
    };

    setBlueprintBoundary(boundary);
    setCurrentShape(null);
    setMeasurementTool('select');
  };

  // Product Tool Handlers
  const handleProductClick = (point) => {
    if (!activeProduct) return;

    // Calculate the rectangle based on product dimensions
    const meterPerPixel = activeRoom?.calibration?.floor?.mmPerPixel / 1000 || 0.001;
    const productWidthPixels = (activeProduct.width || 1.0) / meterPerPixel;
    const productHeightPixels = (activeProduct.height || 1.0) / meterPerPixel;

    // For wall view, we need to handle differently
    if (viewMode === 'wall') {
      // In wall view, place product on the wall surface
      const wallWidth = selectedWallData?.width || 1.0;
      const wallHeight = activeRoom?.wallHeight || 2.5;
      
      // Calculate wall position
      const wallLeft = selectedWallData?.left || 0;
      const wallTop = selectedWallData?.top || 0;
      
      // Place product centered at click point
      const productLeft = point.x - productWidthPixels / 2;
      const productTop = point.y - productHeightPixels / 2;
      
      const points = [
        { x: productLeft, y: productTop },
        { x: productLeft + productWidthPixels, y: productTop },
        { x: productLeft + productWidthPixels, y: productTop + productHeightPixels },
        { x: productLeft, y: productTop + productHeightPixels },
      ];

      addMeasurement({ 
        type: 'polygon', 
        points, 
        isExclusion: false,
        isTileMarker: false,
        isRoomBoundary: false,
        isProduct: true,
        productId: activeProductId,
        productName: activeProduct.name,
        productColor: activeProduct.color,
        productWidth: activeProduct.width || 1.0,
        productHeight: activeProduct.height || 1.0,
        roomName: activeProduct.name,
      });
    } else {
      // Floor view - place product on floor
      const points = [
        point,
        { x: point.x + productWidthPixels, y: point.y },
        { x: point.x + productWidthPixels, y: point.y + productHeightPixels },
        { x: point.x, y: point.y + productHeightPixels },
      ];

      addMeasurement({ 
        type: 'polygon', 
        points, 
        isExclusion: false,
        isTileMarker: false,
        isRoomBoundary: false,
        isProduct: true,
        productId: activeProductId,
        productName: activeProduct.name,
        productColor: activeProduct.color,
        productWidth: activeProduct.width || 1.0,
        productHeight: activeProduct.height || 1.0,
        roomName: activeProduct.name,
      });
    }
  };

  // Paint Tool Handlers
  const handlePaintClick = (point) => {
    if (!currentShape) {
      setCurrentShape({ 
        type: 'paint', 
        start: point,
        paintColor: '#ef4444' // Default red
      });
    }
  };

  const handlePaintMove = (e) => {
    if (!currentShape || currentShape.type !== 'paint') return;

    const stage = e.target.getStage();
    const pointerPos = stage.getPointerPosition();
    const x = (pointerPos.x - stagePos.x) / scale;
    const y = (pointerPos.y - stagePos.y) / scale;

    setCurrentShape({ ...currentShape, end: { x, y } });
  };

  const handlePaintComplete = () => {
    if (!currentShape || !currentShape.end) return;

    const { start, end, paintColor } = currentShape;
    const points = [
      start,
      { x: end.x, y: start.y },
      end,
      { x: start.x, y: end.y },
    ];

    addMeasurement({ 
      type: 'polygon', 
      points, 
      isExclusion: false,
      isTileMarker: false,
      isRoomBoundary: false,
      isPaint: true,
      paintColor: paintColor || '#ef4444',
      roomName: 'Paint Area',
    });
    setCurrentShape(null);
  };

  const handleRectangleClick = (point) => {
    if (!currentShape) {
      setCurrentShape({ 
        type: 'rectangle', 
        start: point,
        isTileMarker: measurementTool === 'tilemarker'
      });
    }
  };

  const handleRectangleMove = (e) => {
    if (!currentShape || currentShape.type !== 'rectangle') return;

    const stage = e.target.getStage();
    const pointerPos = stage.getPointerPosition();
    const x = (pointerPos.x - stagePos.x) / scale;
    const y = (pointerPos.y - stagePos.y) / scale;

    setCurrentShape({ ...currentShape, end: { x, y } });
  };

  const handleRectangleComplete = () => {
    if (!currentShape || !currentShape.end) return;

    const { start, end, isTileMarker } = currentShape;
    const points = [
      start,
      { x: end.x, y: start.y },
      end,
      { x: start.x, y: end.y },
    ];

    addMeasurement({ 
      type: 'polygon', 
      points, 
      isExclusion: false,
      isTileMarker: isTileMarker || false,
      isRoomBoundary: !isTileMarker
    });
    setCurrentShape(null);
  };

  // One click handler for BOTH closed rings and open paths — identical interaction (click,
  // click, click…), identical snapping. The only difference is how the shape ENDS: a polygon
  // closes when you click its first vertex; a path has no closing step and finishes explicitly
  // (double-click, Enter, or the ✓ button), which is exactly the Loom workflow.
  const handlePolygonClick = (rawPoint) => {
    const isTilePolygon = measurementTool === 'tilepolygon';
    const isExclusion = measurementTool === 'exclusion';
    const drawingLine = measurementTool === 'line';
    // Snap the click to nearby geometry (endpoint / edge / intersection).
    const point = snapImagePoint(rawPoint);

    if (!currentShape) {
      setCurrentShape({
        type: 'polygon',
        points: [point],
        isTilePolygon,
        isExclusion,
        // An in-progress open path. `extendingId` is set when the user is continuing an
        // existing measurement rather than starting a new one (see startExtendingPath).
        isLine: drawingLine,
        extendingId: null,
        prependToStart: false,
      });
    } else {
      const newPoints = [...currentShape.points, point];

      // Close when clicking near the first vertex. Threshold is SCREEN-space (constant on
      // screen at any zoom) — the old fixed image-space threshold snapped prematurely when
      // zoomed out and refused to close when zoomed in.
      // A path never auto-closes: clicking back at the start is a legitimate vertex.
      if (!currentShape.isLine && newPoints.length >= 3) {
        const firstPoint = newPoints[0];
        if (calculateDistance(point, firstPoint) < 12 / scale) {
          finalizePolygon(newPoints.slice(0, -1), { isExclusion, isTileMarker: isTilePolygon });
          setCurrentShape(null);
          setSnapIndicator(null);
          return;
        }
      }

      setCurrentShape({ ...currentShape, points: newPoints });
    }
  };

  // Clean + validate a freshly drawn ring, then add it. Rounds coordinates and removes
  // duplicate vertices so the shoelace area is stable; warns (non-blocking) on self-crossing.
  const finalizePolygon = (points, { isExclusion, isTileMarker }) => {
    let clean = dedupeConsecutive(points, 0.5).map((p) => roundPoint(p, 2));
    if (clean.length < 3) return;
    if (isSelfIntersecting(clean)) {
      // Keep it (user can fix vertices) but let them know the shape crosses itself.
      console.warn('Polygon self-intersects; area may be inaccurate until fixed.');
    }
    addMeasurement({
      type: 'polygon',
      points: clean,
      isExclusion,
      isTileMarker,
      isRoomBoundary: !isTileMarker && !isExclusion,
    });
  };

  // Finish the open path in progress. Two vertices are enough — a single wall IS a measurement.
  // Finishing an extension writes the points back onto the ORIGINAL measurement, so continuing
  // a path later never creates a second object (the "stop anywhere, continue later" workflow).
  const finalizeLine = () => {
    if (!currentShape?.isLine) return;
    // Finishing is a double-click, and Konva delivers its two `click` events first — so the last
    // vertex is placed twice. Identical points would dedupe at any epsilon, but the pointer
    // usually drifts a pixel or two between the clicks, which would otherwise leave a spurious
    // few-centimetre segment at the end of the run. Dedupe within 3 SCREEN pixels instead:
    // vertices the user cannot see apart are not vertices they meant to place.
    const eps = Math.max(0.5, 3 / scale);
    const clean = dedupeConsecutive(currentShape.points, eps, false).map((p) => roundPoint(p, 2));
    const { extendingId, prependToStart } = currentShape;
    setCurrentShape(null);
    setSnapIndicator(null);

    if (extendingId) {
      const target = measurements.find((m) => m.id === extendingId);
      if (!target) return;
      // `clean` starts at the endpoint being extended from (seeded by startExtendingPath), so
      // drop that shared vertex before joining to avoid a zero-length segment.
      const added = clean.slice(1);
      if (added.length === 0) return;
      const nextPoints = prependToStart
        ? [...added.reverse(), ...target.points]
        : [...target.points, ...added];
      updateMeasurementPoints(extendingId, nextPoints);
      setSelectedMeasurementId(extendingId);
      return;
    }

    if (clean.length < 2) return;
    addMeasurement({
      type: POLYLINE,
      points: clean,
      isExclusion: false,
      isTileMarker: false,
      isRoomBoundary: false,
    });
  };

  const handlePolygonMove = (e) => {
    if (!currentShape || currentShape.type !== 'polygon' || currentShape.points.length === 0) return;

    const stage = e.target.getStage();
    const pointerPos = stage.getPointerPosition();
    const x = (pointerPos.x - stagePos.x) / scale;
    const y = (pointerPos.y - stagePos.y) / scale;

    const snapped = snapImagePoint({ x, y });
    updateSnapIndicator({ x, y });
    setCurrentShape({ ...currentShape, previewPoint: snapped });
  };

  const addMeasurement = (measurement) => {
    const now = new Date().toISOString();
    // No hardcoded/auto name (P2): a new boundary starts unnamed and shows its building element
    // type until the user names it. Names always come from user-created data.
    const enriched = { ...measurement, id: uid(), createdAt: now, updatedAt: now };
    const newMeasurements = [...measurements, enriched];
    setMeasurements(newMeasurements);
    saveMeasurements(newMeasurements);
    addToHistory(newMeasurements);
  };

  // Replace one measurement's geometry, stamping updatedAt. The single write path for every
  // structural edit (extend, merge, add/delete vertex), so all of them round coordinates, save
  // and land in undo history identically — labels and figures then follow from the geometry.
  const updateMeasurementPoints = (id, points) => {
    const rounded = points.map((p) => roundPoint(p, 2));
    const newMeasurements = measurements.map((m) =>
      m.id === id ? { ...m, points: rounded, updatedAt: new Date().toISOString() } : m
    );
    setMeasurements(newMeasurements);
    saveMeasurements(newMeasurements);
    addToHistory(newMeasurements);
  };

  // Continue an existing path from one of its loose ends: seed the in-progress shape with that
  // endpoint and keep drawing. Finishing writes back onto the same measurement (finalizeLine),
  // so "stop anywhere, continue later, extend later" never fragments one wall run into many.
  const startExtendingPath = (id, fromStart) => {
    const m = measurements.find((x) => x.id === id);
    if (!m || !isLine(m) || !m.points?.length) return;
    const anchor = fromStart ? m.points[0] : m.points[m.points.length - 1];
    setMeasurementTool('line');
    setSelectedMeasurementId(id);
    setCurrentShape({
      type: 'polygon',
      points: [{ x: anchor.x, y: anchor.y }],
      isTilePolygon: false,
      isExclusion: false,
      isLine: true,
      extendingId: id,
      prependToStart: fromStart,
    });
  };

  // Merge a path with another whose loose end meets one of ours, joining them into a single
  // measurement (the "merge later" half of the workflow). Only endpoint-to-endpoint joins are
  // considered: that is unambiguous, so the result never depends on click order or luck.
  // Returns false when nothing is near enough to join.
  const mergePathWithNearest = (id) => {
    const m = measurements.find((x) => x.id === id);
    if (!m || !isLine(m) || m.points.length < 2) return false;

    // Endpoints only have to be within a snap of each other — they are usually snapped exactly
    // onto one another, but a hand-placed joint should still merge.
    const tol = Math.max(snapTolerance(), 12 / scale);
    let best = null;
    for (const other of measurements) {
      if (other.id === id || !isLine(other)) continue;
      const join = joinOpenPaths(m.points, other.points, tol);
      if (join && (!best || join.distance < best.join.distance)) best = { join, other };
    }
    if (!best) return false;

    // Absorb the other path into this one: one measurement, one continuous run.
    const merged = measurements
      .filter((x) => x.id !== best.other.id)
      .map((x) =>
        x.id === id
          ? {
              ...x,
              points: best.join.points.map((p) => roundPoint(p, 2)),
              updatedAt: new Date().toISOString(),
            }
          : x
      );
    setMeasurements(merged);
    saveMeasurements(merged);
    addToHistory(merged);
    setSelectedMeasurementId(id);
    return true;
  };

  // Update several metadata fields of a measurement at once (name/category/color/objectType/
  // notes), stamping updatedAt. Used by the enriched measurement editor (Priorities 2/4/7).
  const updateMeasurementFields = (id, fields) => {
    const newMeasurements = measurements.map((m) =>
      m.id === id ? { ...m, ...fields, updatedAt: new Date().toISOString() } : m
    );
    setMeasurements(newMeasurements);
    saveMeasurements(newMeasurements);
    addToHistory(newMeasurements);
  };

  const deleteMeasurement = (id) => {
    const newMeasurements = measurements.filter((m) => m.id !== id);
    setMeasurements(newMeasurements);
    saveMeasurements(newMeasurements);
    addToHistory(newMeasurements);
    if (selectedMeasurementId === id) {
      setSelectedMeasurementId(null);
    }
  };

  // Blueprint → Measurement → Asset: turn a measurement into an Asset, preserving its geometry,
  // dimensions, colour, classification (building element + subtype) and links (project, building,
  // drawing, and the source measurement id for traceability). Uses the shared building ontology
  // and the full Company → Project → Building → Drawing → Measurement → Asset hierarchy.
  const createAssetFromMeasurement = async (m) => {
    if (!projectId || creatingAsset) return;
    const el = elementOf(m);
    const line = isLine(m);
    const meterPerPixel = calibrationData ? calibrationData.mmPerPixel / 1000 : null;
    // An open path encloses no area: running the shoelace over it would invent one by treating
    // its two loose ends as joined, and that fabricated number would be written to the Asset.
    const area = !line && meterPerPixel && m.points ? calculateArea(m.points, meterPerPixel) : 0;
    // Ring → perimeter, path → total run. The same figure the canvas and the export report.
    const perimeter =
      meterPerPixel && m.points ? pathLengthM(m.points, meterPerPixel, isClosed(m)) : 0;
    const name = (m.name || m.roomName || el.name || 'Measurement').trim();
    setCreatingAsset(true);
    try {
      await assetsApi.create({
        name,
        projectId,
        buildingId: activeDrawing?.buildingId || null,
        drawingId: activeDrawing?.id || null,
        sourceMeasurementClientId: String(m.id),
        buildingElementTypeId: m.buildingElementTypeId || null,
        buildingElementSubtypeId: m.buildingElementSubtypeId || null,
        status: 'ACTIVE',
        priority: 'MEDIUM',
        // Preserve the full measurement context so a QS can trace/verify the asset back to the
        // blueprint. Geometry + derived dimensions + colour + classification are all retained.
        metadata: {
          source: 'measurement',
          measurementClientId: String(m.id),
          drawingId: activeDrawing?.id || null,
          buildingElementType: el.name,
          buildingElementSubtype: el.subtype || null,
          color: m.color || el.color || null,
          measurementType: line ? 'length' : measurementMode === 'volume' ? 'volume' : 'area',
          // Record the geometry as what it actually is, so anything reading the asset back
          // knows not to close the ring.
          geometry: { type: line ? POLYLINE : 'polygon', points: m.points || [] },
          dimensions: {
            areaM2: Number(area.toFixed(3)),
            perimeterM: Number(perimeter.toFixed(3)),
            ...(line ? { totalLengthM: Number(perimeter.toFixed(3)) } : {}),
            heightM: m.height != null ? Number(m.height) : null,
          },
          calibration: calibrationData || null,
        },
      });
      toast?.success?.(`Asset “${name}” created from measurement`);
    } catch (err) {
      toast?.error?.(
        err?.response?.data?.error?.message || 'Could not create the asset from this measurement'
      );
    } finally {
      setCreatingAsset(false);
    }
  };

  const updateMeasurementLabel = (id, newName) => {
    // Write both the canonical `name` (Priority 2) and the legacy `roomName` so the context-menu
    // rename stays consistent with the editor and older renders that still read roomName.
    const newMeasurements = measurements.map((m) =>
      m.id === id ? { ...m, name: newName, roomName: newName, updatedAt: new Date().toISOString() } : m
    );
    setMeasurements(newMeasurements);
    saveMeasurements(newMeasurements);
    addToHistory(newMeasurements);
  };

  const updateMeasurementProperty = (id, property, value) => {
    const newMeasurements = measurements.map(m => 
      m.id === id ? { ...m, [property]: value } : m
    );
    setMeasurements(newMeasurements);
    saveMeasurements(newMeasurements);
    addToHistory(newMeasurements);
  };

  // Minimum vertices a measurement can be reduced to: a ring needs a triangle, a path needs a
  // single segment. Deleting past the minimum would leave geometry that measures nothing.
  const minVertices = (m) => (isLine(m) ? 2 : 3);

  const deletePoint = (measurementId, pointIndex) => {
    const measurement = measurements.find(m => m.id === measurementId);
    if (!measurement) return;
    const min = minVertices(measurement);
    if (measurement.points.length <= min) {
      alert(`Cannot delete point. Minimum ${min} points required.`);
      return;
    }
    const newPoints = measurement.points.filter((_, idx) => idx !== pointIndex);
    updateMeasurementPoints(measurementId, newPoints);
  };

  // Insert a vertex midway along the segment that FOLLOWS pointIndex. On an open path the last
  // vertex has no following segment (there is no wrap edge), so it extends from the end instead
  // — which is what "add a point here" means at the loose end of a wall run.
  const addPointAfter = (measurementId, pointIndex) => {
    const measurement = measurements.find(m => m.id === measurementId);
    if (!measurement) return;
    const points = measurement.points;
    const isLast = pointIndex === points.length - 1;

    if (isLine(measurement) && isLast) {
      startExtendingPath(measurementId, false);
      return;
    }

    const nextIndex = (pointIndex + 1) % points.length;
    const newPoint = {
      x: (points[pointIndex].x + points[nextIndex].x) / 2,
      y: (points[pointIndex].y + points[nextIndex].y) / 2
    };

    // On a ring, the vertex after the last one is the wrap edge's midpoint. Appending and
    // inserting at index 0 describe the same ring, but appending leaves every existing vertex
    // index untouched — so the edge indices in `hiddenWalls` still point at the same walls.
    const insertAt = isLast ? points.length : nextIndex;
    const newPoints = [
      ...points.slice(0, insertAt),
      newPoint,
      ...points.slice(insertAt)
    ];
    updateMeasurementPoints(measurementId, newPoints);
  };

  // Insert a vertex where the user clicked an edge of a selected polygon (Sprint 1). Finds the
  // nearest edge, splits it at the projected point, and selects nothing new (keeps selection).
  const insertVertexOnEdgeAt = (measurementId, imagePoint) => {
    const measurement = measurements.find((m) => m.id === measurementId);
    if (!measurement || !measurement.points || measurement.points.length < 2) return;
    const pts = measurement.points;
    // Walk only the REAL segments: an open path has no wrap edge, so a click near the straight
    // line between its two loose ends must not drop a vertex onto a segment that isn't there.
    const segments = edgeCount(pts, isClosed(measurement));
    let bestIdx = -1;
    let bestDist = Infinity;
    let bestPoint = null;
    for (let i = 0; i < segments; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const { point, distance } = closestPointOnSegment(imagePoint, a, b);
      if (distance < bestDist) {
        bestDist = distance;
        bestIdx = i;
        bestPoint = point;
      }
    }
    // Only insert if the click was reasonably close to an edge (screen-space tolerance).
    if (bestIdx < 0 || bestDist > 10 / scale) return;
    const insertAt = bestIdx + 1;
    const newPoints = [
      ...pts.slice(0, insertAt),
      roundPoint(bestPoint, 2),
      ...pts.slice(insertAt),
    ];
    updateMeasurementPoints(measurementId, newPoints);
  };

  // Duplicate a measurement, offset slightly so it's visible (context-menu action).
  const duplicateMeasurement = (id) => {
    const m = measurements.find((x) => x.id === id);
    if (!m) return;
    const copy = {
      ...m,
      id: uid(),
      points: m.points.map((p) => roundPoint({ x: p.x + 15, y: p.y + 15 }, 2)),
      roomName: m.roomName ? `${m.roomName} copy` : m.roomName,
    };
    const newMeasurements = [...measurements, copy];
    setMeasurements(newMeasurements);
    saveMeasurements(newMeasurements);
    addToHistory(newMeasurements);
    setSelectedMeasurementId(copy.id);
  };

  const toggleWallVisibility = (measurementId, edgeIndex) => {
    const measurement = measurements.find(m => m.id === measurementId);
    const hiddenWalls = measurement.hiddenWalls || [];
    
    let newHiddenWalls;
    if (hiddenWalls.includes(edgeIndex)) {
      // Remove from hidden walls (show wall)
      newHiddenWalls = hiddenWalls.filter(i => i !== edgeIndex);
    } else {
      // Add to hidden walls (hide wall)
      newHiddenWalls = [...hiddenWalls, edgeIndex];
    }
    
    const newMeasurements = measurements.map(m =>
      m.id === measurementId ? { ...m, hiddenWalls: newHiddenWalls } : m
    );
    setMeasurements(newMeasurements);
    saveMeasurements(newMeasurements);
    addToHistory(newMeasurements);
  };

  const saveMeasurements = (newMeasurements) => {
    commitRoom({ measurements: newMeasurements, totalArea: calculateTotalArea(newMeasurements) });
  };

  const calculateTotalArea = (measurements) => {
    if (!calibrationData) return 0;

    const meterPerPixel = calibrationData.mmPerPixel / 1000;
    let total = 0;

    measurements.forEach((measurement) => {
      if (measurement.type === 'polygon') {
        const area = calculateArea(measurement.points, meterPerPixel);
        if (measurement.isExclusion) {
          total -= area;
        } else {
          total += area;
        }
      }
    });

    return Math.max(0, total);
  };

  const calculateTileArea = (measurements) => {
    if (!calibrationData) return 0;

    const meterPerPixel = calibrationData.mmPerPixel / 1000;
    let tileTotal = 0;

    measurements.forEach((measurement) => {
      if (measurement.type === 'polygon' && measurement.isTileMarker) {
        const area = calculateArea(measurement.points, meterPerPixel);
        tileTotal += area;
      }
    });

    return tileTotal;
  };

  // History entries snapshot BOTH the measurements and the calibration, so undo/redo covers
  // create/delete/move/exclusion/rename (all in measurements) AND calibration (Sprint 1).
  const addToHistory = (newMeasurements, cal = calibrationData) => {
    const entry = { measurements: newMeasurements, calibration: cal ?? null };
    const newHistory = history.slice(0, historyStep + 1);
    newHistory.push(entry);
    setHistory(newHistory);
    setHistoryStep(newHistory.length - 1);
  };

  // Persist an explicit (measurements, calibration) pair to the room — used by undo/redo where
  // the calibration may differ from the current state (so we can't rely on the closure).
  const persistState = (ms, cal) => {
    const meterPerPixel = cal ? cal.mmPerPixel / 1000 : null;
    let total = 0;
    if (meterPerPixel) {
      ms.forEach((m) => {
        if (m.type === 'polygon') {
          const a = calculateArea(m.points, meterPerPixel);
          total += m.isExclusion ? -a : a;
        }
      });
    }
    commitRoom({ measurements: ms, calibration: cal ?? null, totalArea: Math.max(0, total) });
  };

  const restoreHistoryEntry = (entry) => {
    setMeasurements(entry.measurements);
    setCalibrationData(entry.calibration ?? null);
    persistState(entry.measurements, entry.calibration ?? null);
  };

  const undo = () => {
    if (historyStep > 0) {
      const newStep = historyStep - 1;
      setHistoryStep(newStep);
      restoreHistoryEntry(history[newStep]);
    }
  };

  const redo = () => {
    if (historyStep < history.length - 1) {
      const newStep = historyStep + 1;
      setHistoryStep(newStep);
      restoreHistoryEntry(history[newStep]);
    }
  };

  // Memoize the derived areas so they only recompute when the geometry or calibration changes
  // — not on every hover / snap-indicator / selection state change (Sprint 7 perf).
  const totalArea = useMemo(
    () => calculateTotalArea(measurements),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [measurements, calibrationData]
  );
  const tileArea = useMemo(
    () => calculateTileArea(measurements),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [measurements, calibrationData]
  );

  // Switch what the user is measuring. Picking a type re-dresses the workspace around the SAME
  // engine — toolbar, summary and Inspector follow the mode; nothing about how a measurement is
  // drawn, snapped or calculated changes.
  //
  // The two housekeeping steps matter: a shape half-drawn under the old toolbar has no meaning
  // under the new one, and an armed tool the new toolbar doesn't show would keep drawing
  // invisibly on the next click — so the draw is cancelled and the pointer handed back.
  const changeMeasurementMode = (mode) => {
    if (mode === measurementMode) return;
    setCurrentShape(null);
    setSnapIndicator(null);
    setMeasurementMode(mode);
    if (!toolFitsMode(measurementTool, mode)) setMeasurementTool('select');
  };

  // Generic measurement summary (drives the Area/Volume sidebar panel). Boundaries counted
  // as "spaces"; exclusions subtracted to give the net area.
  const computeSummaryStats = () => {
    const meterPerPixel = calibrationData ? calibrationData.mmPerPixel / 1000 : null;
    const areaOf = (m) =>
      meterPerPixel && m.type === 'polygon' ? calculateArea(m.points, meterPerPixel) : 0;

    const boundaries = measurements.filter(
      (m) => m.type === 'polygon' && !m.isExclusion && !m.isTileMarker && !m.isProduct && !m.isPaint
    );
    const exclusions = measurements.filter((m) => m.type === 'polygon' && m.isExclusion);
    // Open paths: length-only measurements. They are counted separately and can never reach the
    // area totals above, which still see closed rings exclusively.
    const lines = measurements.filter((m) => isLine(m));

    // Total length along a measurement — the ring's perimeter, or the path's run. Same
    // primitive, `closed` is the only difference.
    const lengthOf = (m) =>
      meterPerPixel && m.points ? pathLengthM(m.points, meterPerPixel, isClosed(m)) : 0;
    const perimeterOf = (m) => (m.type === 'polygon' ? lengthOf(m) : 0);

    const projectArea = boundaries.reduce((sum, m) => sum + areaOf(m), 0);
    const excludedArea = exclusions.reduce((sum, m) => sum + areaOf(m), 0);
    const netArea = Math.max(0, projectArea - excludedArea);
    const perimeter = boundaries.reduce((sum, m) => sum + perimeterOf(m), 0);
    const lineLength = lines.reduce((sum, m) => sum + lengthOf(m), 0);
    const selectedArea =
      selectedMeasurement && !selectedMeasurement.isExclusion ? areaOf(selectedMeasurement) : null;
    // For a path there is no perimeter, so the selected figure is its total run — which is what
    // the sidebar shows against a wall measurement.
    const selectedPerimeter = selectedMeasurement ? lengthOf(selectedMeasurement) : null;

    return {
      projectArea,
      excludedArea,
      netArea,
      perimeter,
      lineLength,
      lineCount: lines.length,
      selectedArea,
      selectedPerimeter,
      selectedIsLine: !!selectedMeasurement && isLine(selectedMeasurement),
      spaceCount: boundaries.length,
      measuredSpaces: boundaries.filter((m) => areaOf(m) > 0).length,
    };
  };
  const summaryStats = useMemo(
    () => computeSummaryStats(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [measurements, calibrationData, selectedMeasurementId, measurementMode]
  );

  // Keyboard shortcuts (Sprint 1): Delete/Backspace remove the selection; Enter finishes an
  // open path; Esc clears selection / cancels an in-progress draw / closes the context menu;
  // Ctrl+Z undo, Ctrl+Shift+Z or Ctrl+Y redo. All are no-ops while typing in a field.
  useEffect(() => {
    const onKeyDown = (e) => {
      const el = e.target;
      const tag = (el?.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || el?.isContentEditable;
      const mod = e.ctrlKey || e.metaKey;

      // Enter finishes the path in progress, so the user can stop anywhere without hunting for
      // a control — the keyboard half of the double-click gesture.
      if (e.key === 'Enter' && !typing && currentShape?.isLine) {
        e.preventDefault();
        finalizeLine();
        return;
      }

      if (mod && (e.key === 'z' || e.key === 'Z')) {
        if (typing) return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && (e.key === 'y' || e.key === 'Y')) {
        if (typing) return;
        e.preventDefault();
        redo();
        return;
      }
      if (e.key === 'Escape') {
        // Never while typing: Escape in the Inspector's Name field would clear the selection and
        // take the panel down with it, mid-edit. The user leaves the field first (or closes the
        // panel with its own control) — the Inspector stays open until they say otherwise.
        if (typing) return;
        setSelectedMeasurementId(null);
        setContextMenu(null);
        setCurrentShape(null);
        setSnapIndicator(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (typing || !selectedMeasurementId) return;
        e.preventDefault();
        deleteMeasurement(selectedMeasurementId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMeasurementId, measurements, history, historyStep, currentShape]);

  const handleZoom = (delta) => {
    const newScale = Math.max(0.1, Math.min(5, scale + delta));
    setScale(newScale);
  };

  // --- AI review: highlight → zoom → focus (TASKS 4, 8) ---------------------
  //
  // The client's complaint was that confidence/approve/reject told them nothing about WHICH shape
  // they were judging. On a 60-room sheet the selected proposal could be anywhere, at any zoom —
  // so selecting one now brings the canvas to it: the view centres on the geometry and zooms so
  // the shape fills a comfortable portion of the viewport.
  //
  // It is keyed on the proposal ID, never on the proposal object. Keying on the object would
  // re-fire the moment anything in the review queue changed — the same class of bug that used to
  // close the Inspector on the first keystroke.
  const focusOnGeometry = useCallback(
    (points) => {
      const box = containerRef.current;
      if (!box || !image || !Array.isArray(points) || points.length < 2) return;

      const xs = points.map((p) => p.x * image.width);
      const ys = points.map((p) => p.y * image.height);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const width = Math.max(1, maxX - minX);
      const height = Math.max(1, maxY - minY);

      const viewW = box.offsetWidth || 800;
      const viewH = box.offsetHeight || 600;
      // 0.55 leaves the shape surrounded by its context: a boundary zoomed to the very edges of
      // the viewport is impossible to judge, because judging it means seeing what it abuts.
      const target = Math.max(0.1, Math.min(5, Math.min(viewW / width, viewH / height) * 0.55));

      setScale(target);
      setStagePos({
        x: viewW / 2 - ((minX + maxX) / 2) * target,
        y: viewH / 2 - ((minY + maxY) / 2) * target,
      });
    },
    [image]
  );

  const focusProposal = useCallback(
    (proposalId) => {
      setSelectedProposalId(proposalId);
      const proposal = assistRef.current?.proposals?.find((p) => p.id === proposalId);
      if (proposal) focusOnGeometry(proposal.points);
    },
    [focusOnGeometry]
  );

  // --- AI Assist: approved proposals → measurements (TASK 13) ---------------
  //
  // This is the ONLY bridge from the AI subsystem into the user's data, and it deliberately runs
  // through the SAME engine a hand-drawn polygon runs through:
  //   normalized points → image pixels → postProcessDetectedPolygons (close/dedupe/clean/wind)
  //   → the store → the existing takeoff autosave.
  // So an AI-created space is not a special kind of measurement — the instant it exists it IS a
  // measurement: editable, deletable, classifiable, exportable, and indistinguishable from one
  // the user drew. No duplicate geometry code, and no second persistence path.
  //
  // A proposal's HOLES (a courtyard, a lightwell, a riser the geometry engine found inside it)
  // become EXCLUSION measurements — which is exactly what an exclusion already means here: an
  // area subtracted from the net. Reusing that semantic is why the areas come out right.
  const createMeasurementsFromProposals = async (seeds) => {
    if (!image || !Array.isArray(seeds) || seeds.length === 0) return [];

    const toPixels = (points) =>
      points.map((pt) => roundPoint({ x: pt.x * image.width, y: pt.y * image.height }, 2));

    // Closed rings and open paths are BOTH already-supported measurement shapes here (polygon and
    // polyline). They are separated only because the polygon repair pass is a polygon repair
    // pass: it requires three points, computes an area and normalises winding, none of which
    // means anything for a wall run. So a path gets the vertex clean-up and nothing else.
    const created = [];
    const createdPaths = [];
    const links = [];

    for (const seed of seeds) {
      const boundaryId = uid();
      // TASK 2 — a Length detection becomes a polyline, everything else a polygon. The server
      // decides which (from the measurement type the analysis ran for); the client just builds
      // the shape it already knows how to build.
      const open = seed.closed === false;
      const measurement = {
        id: boundaryId,
        type: open ? POLYLINE : 'polygon',
        points: toPixels(seed.points),
        isExclusion: false,
        isTileMarker: false,
        isRoomBoundary: !open,
        name: seed.name,
        roomName: seed.name,
        buildingElementTypeId: seed.buildingElementTypeId ?? null,
        buildingElementName: seed.buildingElementName ?? null,
        buildingElementClassification: seed.buildingElementClassification ?? null,
        buildingElementSubtypeId: seed.buildingElementSubtypeId ?? null,
        color: seed.color ?? undefined,
        // A height the DRAWING stated (Volume mode). Absent means the sheet gave none, and the
        // workspace default applies — the AI never invents one.
        ...(Number.isFinite(seed.height) ? { height: seed.height } : {}),
      };
      (open ? createdPaths : created).push(measurement);

      for (const hole of seed.holes || []) {
        created.push({
          id: uid(),
          type: 'polygon',
          points: toPixels(hole),
          isExclusion: true,
          isRoomBoundary: false,
          isTileMarker: false,
          name: `${seed.name} — void`,
          roomName: `${seed.name} — void`,
        });
      }

      // The DURABLE link back to the proposal. Measurements are replaced wholesale on every
      // takeoff save, so their DB ids churn — the stable client id is the right reference (the
      // same reason Asset.sourceMeasurementClientId exists).
      links.push({ proposalId: seed.proposalId, measurementClientId: boundaryId });
    }

    // The shared repair pass: closes rings, drops near-duplicate vertices and tiny artifacts,
    // normalizes winding. The same function Auto Detect used, and the same one the canvas relies
    // on for its own geometry guarantees. Open paths take the vertex clean-up only — the rest of
    // that pass is about enclosed area, which a path does not have.
    const cleanedPaths = createdPaths
      .map((m) => ({ ...m, points: dedupeConsecutive(m.points, 1) }))
      .filter((m) => m.points.length >= 2);
    const cleaned = [...postProcessDetectedPolygons(created), ...cleanedPaths];
    if (cleaned.length === 0) {
      toast.error('Nothing usable came back from that approval — try reshaping the boundary first.');
      return [];
    }

    const next = [...measurements, ...cleaned];
    setMeasurements(next);
    saveMeasurements(next);
    addToHistory(next);

    toast.success(
      `Created ${cleaned.length} measurement${cleaned.length === 1 ? '' : 's'} from the approved ${
        seeds.length === 1 ? 'proposal' : 'proposals'
      }.`
    );

    // Only report links for boundaries that actually survived the repair pass.
    const survived = new Set(cleaned.map((m) => m.id));
    return links.filter((link) => survived.has(link.measurementClientId));
  };

  const assist = useAiAssist({
    projectId,
    drawingId: activeDrawing?.id ?? null,
    page: currentPage,
    image,
    onCreateMeasurements: createMeasurementsFromProposals,
  });
  assistRef.current = assist;

  // AI Assist needs a rendered page to look at. Calibration is NOT required to propose a
  // boundary (geometry is normalized), only to turn it into a real-world area — which the
  // measurement engine already handles and already warns about.
  const canAnalyze = Boolean(currentPage && image && projectId);
  const analyzeBlockedReason = !projectId
    ? 'Open a project first.'
    : !currentPage
      ? 'Select a page to analyse.'
      : !image
        ? 'The page is still loading…'
        : null;


  // Calculate wall data for wall selection
  const getWallsFromMeasurements = () => {
    const floorMeasurements = activeRoom?.measurements?.floor || [];
    const floorCalibration = activeRoom?.calibration?.floor;
    const wallHeight = activeRoom?.wallHeight || 2.5;
    
    if (!floorCalibration) return [];
    
    const meterPerPixel = floorCalibration.mmPerPixel / 1000;
    const walls = [];
    
    floorMeasurements.forEach((measurement, mIdx) => {
      if (measurement.type === 'polygon' && measurement.isRoomBoundary) {
        const points = measurement.points;
        const hiddenWalls = measurement.hiddenWalls || [];
        
        for (let i = 0; i < points.length; i++) {
          if (hiddenWalls.includes(i)) continue;
          
          const start = points[i];
          const end = points[(i + 1) % points.length];
          const length = Math.sqrt(
            Math.pow((end.x - start.x) * meterPerPixel, 2) +
            Math.pow((end.y - start.y) * meterPerPixel, 2)
          );
          
          walls.push({
            measurementId: measurement.id,
            measurementIndex: mIdx,
            wallIndex: i,
            roomName: measurement.roomName || `Room ${mIdx + 1}`,
            length: length,
            height: wallHeight,
            start,
            end,
          });
        }
      }
    });
    
    return walls;
  };

  // Handle opening wall view for a specific wall
  const openWallView = (wall) => {
    setSelectedWallIndex(wall.wallIndex);
    const wallHeightToUse = wall.height || activeRoom?.wallHeight || 2.5;
    // Scale factor: pixels per meter (based on width)
    const pixelsPerMeter = 800 / wall.length;
    // Canvas height should be proportional to wall height using same scale
    const canvasHeightFromHeight = wallHeightToUse * pixelsPerMeter;
    // Cap canvas height to reasonable size but maintain aspect ratio
    const maxCanvasHeight = 600;
    const finalCanvasHeight = Math.min(canvasHeightFromHeight, maxCanvasHeight);
    const finalCanvasWidth = (wall.length / wallHeightToUse) * finalCanvasHeight;
    
    setSelectedWallData({
      ...wall,
      height: wallHeightToUse, // Ensure height is set
      wallSide: wall.wallSide || 'outer', // Default to outer side
      // Create a virtual canvas size based on wall dimensions with proper aspect ratio
      canvasWidth: Math.max(finalCanvasWidth, 400), // At least 400 wide
      canvasHeight: finalCanvasHeight,
      // Scale factor: pixels per meter
      pixelsPerMeter: finalCanvasWidth / wall.length,
    });
    setViewMode('wall');
  };

  // Handle Wall View mode
  if (viewMode === 'wall' && selectedWallData) {
    const wallHeight = activeRoom.wallHeight || 2.5;
    const wallPaints = activeRoom.wallPaints || [];
    const wallTiles = activeRoom.wallTiles || [];
    const wallWindows = activeRoom.wallWindows || [];
    const wallProducts = activeRoom.wallProducts || [];
    const currentSide = selectedWallData.wallSide || 'outer';
    
    // Filter items for this wall AND matching the currently selected side
    const currentWallPaints = wallPaints.filter(p => 
      p.measurementId === selectedWallData.measurementId && 
      p.wallIndex === selectedWallData.wallIndex &&
      (p.wallSide || 'outer') === currentSide
    );
    const currentWallTiles = wallTiles.filter(t => 
      t.measurementId === selectedWallData.measurementId && 
      t.wallIndex === selectedWallData.wallIndex &&
      (t.wallSide || 'outer') === currentSide
    );
    const currentWallWindows = wallWindows.filter(w => 
      w.measurementId === selectedWallData.measurementId && 
      w.wallIndex === selectedWallData.wallIndex &&
      (w.wallSide || 'outer') === currentSide
    );
    const currentWallProducts = wallProducts.filter(p => 
      p.measurementId === selectedWallData.measurementId && 
      p.wallIndex === selectedWallData.wallIndex &&
      (p.wallSide || 'outer') === currentSide
    );

    // Helper to get all elements for this wall
    const allWallElements = [
      ...currentWallPaints.map(p => ({ ...p, elementType: 'paint' })),
      ...currentWallTiles.map(t => ({ ...t, elementType: 'tile' })),
      ...currentWallWindows.map(w => ({ ...w, elementType: 'window' })),
      ...currentWallProducts.map(p => ({ ...p, elementType: 'product' })),
    ];

    // Handle element selection
    const handleElementClick = (element, e) => {
      if (measurementTool !== 'select') return;
      e.cancelBubble = true;
      setSelectedWallElement(element);
    };

    // Handle drag start
    const handleDragStart = (element, e) => {
      if (measurementTool !== 'select') return;
      e.cancelBubble = true;
      setSelectedWallElement(element);
      setIsDraggingElement(true);
      const stage = e.target.getStage();
      const pos = stage.getPointerPosition();
      setElementDragStart({
        x: pos.x,
        y: pos.y,
        elementX: element.x * selectedWallData.canvasWidth,
        elementY: element.y * selectedWallData.canvasHeight,
      });
    };

    // Handle resize start
    const handleResizeStart = (element, handle, e) => {
      e.cancelBubble = true;
      setSelectedWallElement(element);
      setIsResizingElement(true);
      setResizeHandle(handle);
      const stage = e.target.getStage();
      const pos = stage.getPointerPosition();
      setElementDragStart({
        x: pos.x,
        y: pos.y,
        elementX: element.x,
        elementY: element.y,
        elementWidth: element.width,
        elementHeight: element.height,
      });
    };

    // Handle move during drag/resize
    const handleElementMove = (e) => {
      if (!selectedWallElement || (!isDraggingElement && !isResizingElement)) return;
      
      const stage = e.target.getStage();
      const pos = stage.getPointerPosition();
      const dx = pos.x - elementDragStart.x;
      const dy = pos.y - elementDragStart.y;

      if (isDraggingElement) {
        // Calculate new position (in normalized 0-1 coordinates)
        const newX = (elementDragStart.elementX + dx) / selectedWallData.canvasWidth;
        const newY = (elementDragStart.elementY + dy) / selectedWallData.canvasHeight;
        
        // Clamp to wall bounds
        const clampedX = Math.max(0, Math.min(1 - selectedWallElement.width, newX));
        const clampedY = Math.max(0, Math.min(1 - selectedWallElement.height, newY));
        
        updateElementPosition(selectedWallElement, clampedX, clampedY);
      } else if (isResizingElement) {
        const dxNorm = dx / selectedWallData.canvasWidth;
        const dyNorm = dy / selectedWallData.canvasHeight;
        
        let newX = elementDragStart.elementX;
        let newY = elementDragStart.elementY;
        let newWidth = elementDragStart.elementWidth;
        let newHeight = elementDragStart.elementHeight;
        
        // Handle different resize handles
        if (resizeHandle.includes('e')) {
          newWidth = Math.max(0.02, elementDragStart.elementWidth + dxNorm);
        }
        if (resizeHandle.includes('w')) {
          newX = elementDragStart.elementX + dxNorm;
          newWidth = Math.max(0.02, elementDragStart.elementWidth - dxNorm);
        }
        if (resizeHandle.includes('s')) {
          newHeight = Math.max(0.02, elementDragStart.elementHeight + dyNorm);
        }
        if (resizeHandle.includes('n')) {
          newY = elementDragStart.elementY + dyNorm;
          newHeight = Math.max(0.02, elementDragStart.elementHeight - dyNorm);
        }
        
        // Clamp to wall bounds
        newX = Math.max(0, Math.min(1 - newWidth, newX));
        newY = Math.max(0, Math.min(1 - newHeight, newY));
        
        updateElementSize(selectedWallElement, newX, newY, newWidth, newHeight);
      }
    };

    // Handle drag/resize end
    const handleElementMoveEnd = () => {
      setIsDraggingElement(false);
      setIsResizingElement(false);
      setResizeHandle(null);
      setElementDragStart(null);
    };

    // Update element position
    const updateElementPosition = (element, newX, newY) => {
      const ppm = selectedWallData.pixelsPerMeter;
      const updates = {
        x: newX,
        y: newY,
        xMeters: newX * selectedWallData.canvasWidth / ppm,
        yMeters: newY * selectedWallData.canvasHeight / (selectedWallData.canvasHeight / wallHeight),
      };
      
      if (element.elementType === 'paint') {
        const updated = wallPaints.map(p => p.id === element.id ? { ...p, ...updates } : p);
        updateRoom(activeRoomId, { wallPaints: updated });
      } else if (element.elementType === 'tile') {
        const updated = wallTiles.map(t => t.id === element.id ? { ...t, ...updates } : t);
        updateRoom(activeRoomId, { wallTiles: updated });
      } else if (element.elementType === 'window') {
        const updated = wallWindows.map(w => w.id === element.id ? { ...w, ...updates } : w);
        updateRoom(activeRoomId, { wallWindows: updated });
      } else if (element.elementType === 'product') {
        const updated = wallProducts.map(p => p.id === element.id ? { ...p, ...updates } : p);
        updateRoom(activeRoomId, { wallProducts: updated });
      }
    };

    // Update element size
    const updateElementSize = (element, newX, newY, newWidth, newHeight) => {
      const ppm = selectedWallData.pixelsPerMeter;
      const updates = {
        x: newX,
        y: newY,
        width: newWidth,
        height: newHeight,
        xMeters: newX * selectedWallData.canvasWidth / ppm,
        yMeters: newY * selectedWallData.canvasHeight / (selectedWallData.canvasHeight / wallHeight),
        widthMeters: newWidth * selectedWallData.canvasWidth / ppm,
        heightMeters: newHeight * selectedWallData.canvasHeight / (selectedWallData.canvasHeight / wallHeight),
      };
      
      if (element.elementType === 'paint') {
        const updated = wallPaints.map(p => p.id === element.id ? { ...p, ...updates } : p);
        updateRoom(activeRoomId, { wallPaints: updated });
      } else if (element.elementType === 'tile') {
        const updated = wallTiles.map(t => t.id === element.id ? { ...t, ...updates } : t);
        updateRoom(activeRoomId, { wallTiles: updated });
      } else if (element.elementType === 'window') {
        const updated = wallWindows.map(w => w.id === element.id ? { ...w, ...updates } : w);
        updateRoom(activeRoomId, { wallWindows: updated });
      } else if (element.elementType === 'product') {
        const updated = wallProducts.map(p => p.id === element.id ? { ...p, ...updates } : p);
        updateRoom(activeRoomId, { wallProducts: updated });
      }
      
      // Update the selected element reference
      setSelectedWallElement(prev => prev ? { ...prev, ...updates } : null);
    };

    // Deselect when clicking on empty space
    const handleStageClick = (e) => {
      if (e.target === e.target.getStage() || e.target.name() === 'wallBackground') {
        setSelectedWallElement(null);
      }
    };
    
    const handleWallPaintClick = (point) => {
      if (measurementTool !== 'paint') return;
      if (!currentShape) {
        setCurrentShape({ 
          type: 'wallpaint', 
          start: point,
          paintColor: '#ef4444'
        });
      }
    };

    const handleWallPaintMove = (e) => {
      if (!currentShape || currentShape.type !== 'wallpaint') return;
      const stage = e.target.getStage();
      const pointerPos = stage.getPointerPosition();
      setCurrentShape({ ...currentShape, end: pointerPos });
    };

    const handleWallPaintComplete = () => {
      if (!currentShape || !currentShape.end) return;
      
      const { start, end, paintColor } = currentShape;
      const ppm = selectedWallData.pixelsPerMeter;
      
      // Convert pixel coordinates to meters relative to wall
      const newPaint = {
        id: uid(),
        measurementId: selectedWallData.measurementId,
        wallIndex: selectedWallData.wallIndex,
        wallSide: selectedWallData.wallSide || 'outer', // inner or outer
        // Store as relative positions (0-1) of wall dimensions
        x: Math.min(start.x, end.x) / selectedWallData.canvasWidth,
        y: Math.min(start.y, end.y) / selectedWallData.canvasHeight,
        width: Math.abs(end.x - start.x) / selectedWallData.canvasWidth,
        height: Math.abs(end.y - start.y) / selectedWallData.canvasHeight,
        // Also store in meters for 3D
        xMeters: Math.min(start.x, end.x) / ppm,
        yMeters: Math.min(start.y, end.y) / (selectedWallData.canvasHeight / wallHeight),
        widthMeters: Math.abs(end.x - start.x) / ppm,
        heightMeters: Math.abs(end.y - start.y) / (selectedWallData.canvasHeight / wallHeight),
        color: paintColor || '#ef4444',
      };
      
      const updatedPaints = [...wallPaints, newPaint];
      updateRoom(activeRoomId, { wallPaints: updatedPaints });
      setCurrentShape(null);
    };

    const deleteWallPaint = (paintId) => {
      const updatedPaints = wallPaints.filter(p => p.id !== paintId);
      updateRoom(activeRoomId, { wallPaints: updatedPaints });
    };

    const updateWallPaintColor = (paintId, color) => {
      const updatedPaints = wallPaints.map(p => 
        p.id === paintId ? { ...p, color } : p
      );
      updateRoom(activeRoomId, { wallPaints: updatedPaints });
    };

    const updateWallPaintSide = (paintId, wallSide) => {
      const updatedPaints = wallPaints.map(p => 
        p.id === paintId ? { ...p, wallSide } : p
      );
      updateRoom(activeRoomId, { wallPaints: updatedPaints });
    };

    // Wall Product Handlers
    const handleWallProductClick = (point) => {
      if (!activeProduct) {
        alert('Please select a product from the Products tab first');
        return;
      }

      const ppm = selectedWallData.pixelsPerMeter;
      const productWidthPixels = (activeProduct.width || 1.0) * ppm;
      const productHeightPixels = (activeProduct.height || 1.0) * (selectedWallData.canvasHeight / wallHeight);

      // Center the product at the click point
      const centerX = point.x;
      const centerY = point.y;
      
      const x = Math.max(0, centerX - productWidthPixels / 2);
      const y = Math.max(0, centerY - productHeightPixels / 2);
      const width = Math.min(productWidthPixels, selectedWallData.canvasWidth - x);
      const height = Math.min(productHeightPixels, selectedWallData.canvasHeight - y);

      const newProduct = {
        id: uid(),
        measurementId: selectedWallData.measurementId,
        wallIndex: selectedWallData.wallIndex,
        wallSide: selectedWallData.wallSide || 'outer',
        // Store as relative positions (0-1) of wall dimensions
        x: x / selectedWallData.canvasWidth,
        y: y / selectedWallData.canvasHeight,
        width: width / selectedWallData.canvasWidth,
        height: height / selectedWallData.canvasHeight,
        // Also store in meters for 3D
        xMeters: x / ppm,
        yMeters: y / (selectedWallData.canvasHeight / wallHeight),
        widthMeters: width / ppm,
        heightMeters: height / (selectedWallData.canvasHeight / wallHeight),
        productId: activeProductId,
        productName: activeProduct.name,
        productColor: activeProduct.color,
        productWidth: activeProduct.width || 1.0,
        productHeight: activeProduct.height || 1.0,
        productDepth: activeProduct.depth || 0.1,
        roomName: activeProduct.name,
      };

      const updatedProducts = [...wallProducts, newProduct];
      updateRoom(activeRoomId, { wallProducts: updatedProducts });
    };

    // Wall Tile Handlers
    const handleWallTileClick = (point) => {
      if (!currentShape) {
        setCurrentShape({ 
          type: 'walltile', 
          start: point,
          tileColor: '#e5e7eb' // Default gray tile
        });
      }
    };

    const handleWallTileMove = (e) => {
      if (!currentShape || currentShape.type !== 'walltile') return;
      const stage = e.target.getStage();
      const pointerPos = stage.getPointerPosition();
      setCurrentShape({ ...currentShape, end: pointerPos });
    };

    const handleWallTileComplete = () => {
      if (!currentShape || !currentShape.end) return;
      
      const { start, end, tileColor } = currentShape;
      const ppm = selectedWallData.pixelsPerMeter;
      
      const newTile = {
        id: uid(),
        measurementId: selectedWallData.measurementId,
        wallIndex: selectedWallData.wallIndex,
        wallSide: selectedWallData.wallSide || 'outer',
        x: Math.min(start.x, end.x) / selectedWallData.canvasWidth,
        y: Math.min(start.y, end.y) / selectedWallData.canvasHeight,
        width: Math.abs(end.x - start.x) / selectedWallData.canvasWidth,
        height: Math.abs(end.y - start.y) / selectedWallData.canvasHeight,
        widthMeters: Math.abs(end.x - start.x) / ppm,
        heightMeters: Math.abs(end.y - start.y) / (selectedWallData.canvasHeight / wallHeight),
        color: tileColor || '#e5e7eb',
      };
      
      const updatedTiles = [...wallTiles, newTile];
      updateRoom(activeRoomId, { wallTiles: updatedTiles });
      setCurrentShape(null);
    };

    const deleteWallTile = (tileId) => {
      const updatedTiles = wallTiles.filter(t => t.id !== tileId);
      updateRoom(activeRoomId, { wallTiles: updatedTiles });
    };

    const updateWallTileColor = (tileId, color) => {
      const updatedTiles = wallTiles.map(t => 
        t.id === tileId ? { ...t, color } : t
      );
      updateRoom(activeRoomId, { wallTiles: updatedTiles });
    };

    // Wall Window Handlers
    const handleWallWindowClick = (point) => {
      if (!currentShape) {
        setCurrentShape({ 
          type: 'wallwindow', 
          start: point,
        });
      }
    };

    const handleWallWindowMove = (e) => {
      if (!currentShape || currentShape.type !== 'wallwindow') return;
      const stage = e.target.getStage();
      const pointerPos = stage.getPointerPosition();
      setCurrentShape({ ...currentShape, end: pointerPos });
    };

    const handleWallWindowComplete = () => {
      if (!currentShape || !currentShape.end) return;
      
      const { start, end } = currentShape;
      const ppm = selectedWallData.pixelsPerMeter;
      
      const newWindow = {
        id: uid(),
        measurementId: selectedWallData.measurementId,
        wallIndex: selectedWallData.wallIndex,
        wallSide: selectedWallData.wallSide || 'outer',
        x: Math.min(start.x, end.x) / selectedWallData.canvasWidth,
        y: Math.min(start.y, end.y) / selectedWallData.canvasHeight,
        width: Math.abs(end.x - start.x) / selectedWallData.canvasWidth,
        height: Math.abs(end.y - start.y) / selectedWallData.canvasHeight,
        widthMeters: Math.abs(end.x - start.x) / ppm,
        heightMeters: Math.abs(end.y - start.y) / (selectedWallData.canvasHeight / wallHeight),
      };
      
      const updatedWindows = [...wallWindows, newWindow];
      updateRoom(activeRoomId, { wallWindows: updatedWindows });
      setCurrentShape(null);
    };

    const deleteWallWindow = (windowId) => {
      const updatedWindows = wallWindows.filter(w => w.id !== windowId);
      updateRoom(activeRoomId, { wallWindows: updatedWindows });
    };

    // Wall Product Update Functions
    const updateWallProductLabel = (productId, roomName) => {
      const updatedProducts = wallProducts.map(p => 
        p.id === productId ? { ...p, roomName } : p
      );
      updateRoom(activeRoomId, { wallProducts: updatedProducts });
    };

    const updateWallProductDimensions = (productId, widthMeters, heightMeters, productDepth) => {
      const ppm = selectedWallData.pixelsPerMeter;
      const updatedProducts = wallProducts.map(p => 
        p.id === productId ? { 
          ...p, 
          widthMeters, 
          heightMeters, 
          productDepth,
          // Update relative dimensions based on new meter dimensions
          width: (widthMeters * ppm) / selectedWallData.canvasWidth,
          height: heightMeters / wallHeight
        } : p
      );
      updateRoom(activeRoomId, { wallProducts: updatedProducts });
    };

    const deleteWallProduct = (productId) => {
      const updatedProducts = wallProducts.filter(p => p.id !== productId);
      updateRoom(activeRoomId, { wallProducts: updatedProducts });
    };

    const setWallSide = (side) => {
      setSelectedWallData(prev => ({
        ...prev,
        wallSide: side
      }));
    };

    // Generic handler for wall element interactions
    const handleWallMouseDown = (e) => {
      const pos = e.target.getStage().getPointerPosition();
      if (measurementTool === 'product') {
        handleWallProductClick(pos);
      } else if (measurementTool === 'paint') {
        handleWallPaintClick(pos);
      } else if (measurementTool === 'walltile') {
        handleWallTileClick(pos);
      } else if (measurementTool === 'wallwindow') {
        handleWallWindowClick(pos);
      }
    };

    const handleWallMouseMove = (e) => {
      if (measurementTool === 'select' && (isDraggingElement || isResizingElement)) {
        handleElementMove(e);
      } else if (measurementTool === 'paint') {
        handleWallPaintMove(e);
      } else if (measurementTool === 'walltile') {
        handleWallTileMove(e);
      } else if (measurementTool === 'wallwindow') {
        handleWallWindowMove(e);
      }
    };

    const handleWallMouseUp = () => {
      if (measurementTool === 'select') {
        handleElementMoveEnd();
      } else if (measurementTool === 'paint') {
        handleWallPaintComplete();
      } else if (measurementTool === 'walltile') {
        handleWallTileComplete();
      } else if (measurementTool === 'wallwindow') {
        handleWallWindowComplete();
      }
    };

    const allWalls = getWallsFromMeasurements();
    
    return (
      <div className="h-full flex">
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Toolbar for Wall view */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 sm:px-4 sm:py-3">
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2">
                <Paintbrush className="w-5 h-5 text-primary" />
                <span className="font-medium">Wall Paint View</span>
                <span className="text-sm text-muted-foreground">
                  — {selectedWallData.roomName} Wall {selectedWallData.wallIndex + 1}
                </span>
              </div>
              
              {/* Wall Side Toggle */}
              <div className="flex items-center gap-2 ml-4 px-3 py-1 bg-secondary rounded-md">
                <span className="text-sm">Paint Side:</span>
                <button
                  onClick={() => setWallSide('inner')}
                  className={`px-3 py-1 rounded text-sm font-medium transition-colors ${
                    (selectedWallData.wallSide || 'outer') === 'inner'
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:bg-muted/80'
                  }`}
                >
                  Outer
                </button>
                <button
                  onClick={() => setWallSide('outer')}
                  className={`px-3 py-1 rounded text-sm font-medium transition-colors ${
                    (selectedWallData.wallSide || 'outer') === 'outer'
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:bg-muted/80'
                  }`}
                >
                  Inner
                </button>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setViewMode('floor');
                    setSelectedWallData(null);
                  }}
                  className="px-3 py-1 rounded text-sm font-medium transition-colors bg-secondary text-secondary-foreground hover:bg-secondary/80"
                >
                  ← Back to Floor
                </button>
                <button
                  onClick={() => setViewMode('3d')}
                  className="px-3 py-1 rounded text-sm font-medium transition-colors bg-secondary text-secondary-foreground hover:bg-secondary/80"
                >
                  View in 3D
                </button>
              </div>
            </div>
          </div>

          {/* Wall Canvas */}
          <div className="flex-1 bg-muted p-8 overflow-auto flex items-center justify-center">
            <div className="overflow-hidden rounded-lg bg-card shadow-lg">
              {/* Wall visualization header */}
              <div className="bg-gray-100 px-4 py-2 border-b flex items-center justify-between">
                <span className="text-sm font-medium">
                  Wall Dimensions: {selectedWallData.length.toFixed(2)}m × {wallHeight}m
                </span>
                <div className="flex items-center gap-2">
                  <ToolButton
                    active={measurementTool === 'select'}
                    onClick={() => setMeasurementTool('select')}
                    icon={<MousePointer className="w-4 h-4" />}
                    tooltip="Select"
                  />
                  <ToolButton
                    active={measurementTool === 'product'}
                    onClick={() => setMeasurementTool('product')}
                    icon={<Package className="w-4 h-4" />}
                    tooltip={`Product${!activeProductId ? ' (Select in Products tab first)' : ` (${activeProduct?.name})`}`}
                  />
                  <ToolButton
                    active={measurementTool === 'paint'}
                    onClick={() => setMeasurementTool('paint')}
                    icon={<Paintbrush className="w-4 h-4" />}
                    tooltip="Paint Area"
                  />
                  <ToolButton
                    active={measurementTool === 'walltile'}
                    onClick={() => setMeasurementTool('walltile')}
                    icon={<Grid3X3 className="w-4 h-4" />}
                    tooltip="Wall Tile"
                  />
                  <ToolButton
                    active={measurementTool === 'wallwindow'}
                    onClick={() => setMeasurementTool('wallwindow')}
                    icon={<PanelTop className="w-4 h-4" />}
                    tooltip="Window"
                  />
                </div>
              </div>
              
              {/* Wall canvas */}
              <Stage
                width={selectedWallData.canvasWidth}
                height={selectedWallData.canvasHeight}
                onMouseDown={handleWallMouseDown}
                onClick={handleStageClick}
                onMouseMove={handleWallMouseMove}
                onMouseUp={handleWallMouseUp}
                style={{ 
                  cursor: ['product', 'paint', 'walltile', 'wallwindow'].includes(measurementTool) 
                    ? 'crosshair' 
                    : (isDraggingElement ? 'grabbing' : (isResizingElement ? 'nwse-resize' : 'default'))
                }}
              >
                <Layer>
                  {/* Wall background */}
                  <Rect
                    name="wallBackground"
                    x={0}
                    y={0}
                    width={selectedWallData.canvasWidth}
                    height={selectedWallData.canvasHeight}
                    fill="#f5f5f5"
                    stroke="#d1d5db"
                    strokeWidth={2}
                  />
                  
                  {/* Grid lines */}
                  {Array.from({ length: Math.ceil(selectedWallData.length) + 1 }).map((_, i) => (
                    <Line
                      key={`vgrid-${i}`}
                      points={[
                        i * selectedWallData.pixelsPerMeter, 0,
                        i * selectedWallData.pixelsPerMeter, selectedWallData.canvasHeight
                      ]}
                      stroke="#e5e7eb"
                      strokeWidth={1}
                    />
                  ))}
                  {Array.from({ length: Math.ceil(wallHeight) + 1 }).map((_, i) => (
                    <Line
                      key={`hgrid-${i}`}
                      points={[
                        0, i * (selectedWallData.canvasHeight / wallHeight),
                        selectedWallData.canvasWidth, i * (selectedWallData.canvasHeight / wallHeight)
                      ]}
                      stroke="#e5e7eb"
                      strokeWidth={1}
                    />
                  ))}
                  
                  {/* Existing paint areas */}
                  {currentWallPaints.map((paint) => {
                    const isSelected = selectedWallElement?.id === paint.id;
                    const x = paint.x * selectedWallData.canvasWidth;
                    const y = paint.y * selectedWallData.canvasHeight;
                    const w = paint.width * selectedWallData.canvasWidth;
                    const h = paint.height * selectedWallData.canvasHeight;
                    const element = { ...paint, elementType: 'paint' };
                    
                    return (
                      <Group key={paint.id}>
                        <Rect
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          fill={paint.color}
                          stroke={isSelected ? '#3b82f6' : paint.color}
                          strokeWidth={isSelected ? 3 : 2}
                          opacity={0.7}
                          onClick={(e) => handleElementClick(element, e)}
                          onMouseDown={(e) => measurementTool === 'select' && handleDragStart(element, e)}
                          style={{ cursor: measurementTool === 'select' ? 'move' : 'default' }}
                        />
                        <Text
                          x={x + 5}
                          y={y + 5}
                          text="Paint"
                          fontSize={12}
                          fill="#fff"
                        />
                        {/* Selection handles */}
                        {isSelected && measurementTool === 'select' && (
                          <>
                            {/* Corner resize handles */}
                            {[
                              { handle: 'nw', cx: x, cy: y },
                              { handle: 'ne', cx: x + w, cy: y },
                              { handle: 'sw', cx: x, cy: y + h },
                              { handle: 'se', cx: x + w, cy: y + h },
                            ].map(({ handle, cx, cy }) => (
                              <Rect
                                key={handle}
                                x={cx - 5}
                                y={cy - 5}
                                width={10}
                                height={10}
                                fill="#3b82f6"
                                stroke="#fff"
                                strokeWidth={1}
                                onMouseDown={(e) => handleResizeStart(element, handle, e)}
                                style={{ cursor: `${handle}-resize` }}
                              />
                            ))}
                            {/* Edge resize handles */}
                            {[
                              { handle: 'n', cx: x + w/2, cy: y },
                              { handle: 's', cx: x + w/2, cy: y + h },
                              { handle: 'w', cx: x, cy: y + h/2 },
                              { handle: 'e', cx: x + w, cy: y + h/2 },
                            ].map(({ handle, cx, cy }) => (
                              <Rect
                                key={handle}
                                x={cx - 4}
                                y={cy - 4}
                                width={8}
                                height={8}
                                fill="#3b82f6"
                                stroke="#fff"
                                strokeWidth={1}
                                onMouseDown={(e) => handleResizeStart(element, handle, e)}
                                style={{ cursor: handle === 'n' || handle === 's' ? 'ns-resize' : 'ew-resize' }}
                              />
                            ))}
                          </>
                        )}
                      </Group>
                    );
                  })}
                  
                  {/* Current drawing paint */}
                  {currentShape && currentShape.type === 'wallpaint' && currentShape.end && (
                    <Rect
                      x={Math.min(currentShape.start.x, currentShape.end.x)}
                      y={Math.min(currentShape.start.y, currentShape.end.y)}
                      width={Math.abs(currentShape.end.x - currentShape.start.x)}
                      height={Math.abs(currentShape.end.y - currentShape.start.y)}
                      fill="rgba(239, 68, 68, 0.3)"
                      stroke="#ef4444"
                      strokeWidth={2}
                      dash={[5, 5]}
                    />
                  )}
                  
                  {/* Existing wall tiles */}
                  {currentWallTiles.map((tile) => {
                    const isSelected = selectedWallElement?.id === tile.id;
                    const x = tile.x * selectedWallData.canvasWidth;
                    const y = tile.y * selectedWallData.canvasHeight;
                    const w = tile.width * selectedWallData.canvasWidth;
                    const h = tile.height * selectedWallData.canvasHeight;
                    const element = { ...tile, elementType: 'tile' };
                    
                    return (
                      <Group key={tile.id}>
                        <Rect
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          fill={tile.color || '#e5e7eb'}
                          stroke={isSelected ? '#3b82f6' : '#9ca3af'}
                          strokeWidth={isSelected ? 3 : 2}
                          onClick={(e) => handleElementClick(element, e)}
                          onMouseDown={(e) => measurementTool === 'select' && handleDragStart(element, e)}
                        />
                        {/* Tile grid pattern */}
                        {Array.from({ length: Math.ceil(w / 30) }).map((_, i) => (
                          <Line
                            key={`tile-v-${tile.id}-${i}`}
                            points={[x + i * 30, y, x + i * 30, y + h]}
                            stroke="#d1d5db"
                            strokeWidth={1}
                          />
                        ))}
                        {Array.from({ length: Math.ceil(h / 30) }).map((_, i) => (
                          <Line
                            key={`tile-h-${tile.id}-${i}`}
                            points={[x, y + i * 30, x + w, y + i * 30]}
                            stroke="#d1d5db"
                            strokeWidth={1}
                          />
                        ))}
                        <Text
                          x={x + 5}
                          y={y + 5}
                          text="Tile"
                          fontSize={12}
                          fill="#374151"
                        />
                        {/* Selection handles */}
                        {isSelected && measurementTool === 'select' && (
                          <>
                            {[
                              { handle: 'nw', cx: x, cy: y },
                              { handle: 'ne', cx: x + w, cy: y },
                              { handle: 'sw', cx: x, cy: y + h },
                              { handle: 'se', cx: x + w, cy: y + h },
                            ].map(({ handle, cx, cy }) => (
                              <Rect
                                key={handle}
                                x={cx - 5}
                                y={cy - 5}
                                width={10}
                                height={10}
                                fill="#3b82f6"
                                stroke="#fff"
                                strokeWidth={1}
                                onMouseDown={(e) => handleResizeStart(element, handle, e)}
                              />
                            ))}
                            {[
                              { handle: 'n', cx: x + w/2, cy: y },
                              { handle: 's', cx: x + w/2, cy: y + h },
                              { handle: 'w', cx: x, cy: y + h/2 },
                              { handle: 'e', cx: x + w, cy: y + h/2 },
                            ].map(({ handle, cx, cy }) => (
                              <Rect
                                key={handle}
                                x={cx - 4}
                                y={cy - 4}
                                width={8}
                                height={8}
                                fill="#3b82f6"
                                stroke="#fff"
                                strokeWidth={1}
                                onMouseDown={(e) => handleResizeStart(element, handle, e)}
                              />
                            ))}
                          </>
                        )}
                      </Group>
                    );
                  })}
                  
                  {/* Current drawing tile */}
                  {currentShape && currentShape.type === 'walltile' && currentShape.end && (
                    <Rect
                      x={Math.min(currentShape.start.x, currentShape.end.x)}
                      y={Math.min(currentShape.start.y, currentShape.end.y)}
                      width={Math.abs(currentShape.end.x - currentShape.start.x)}
                      height={Math.abs(currentShape.end.y - currentShape.start.y)}
                      fill="rgba(156, 163, 175, 0.3)"
                      stroke="#6b7280"
                      strokeWidth={2}
                      dash={[5, 5]}
                    />
                  )}
                  
                  {/* Existing wall windows */}
                  {currentWallWindows.map((win) => {
                    const isSelected = selectedWallElement?.id === win.id;
                    const x = win.x * selectedWallData.canvasWidth;
                    const y = win.y * selectedWallData.canvasHeight;
                    const w = win.width * selectedWallData.canvasWidth;
                    const h = win.height * selectedWallData.canvasHeight;
                    const element = { ...win, elementType: 'window' };
                    
                    return (
                      <Group key={win.id}>
                        {/* Window frame */}
                        <Rect
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          fill="#87ceeb"
                          stroke={isSelected ? '#3b82f6' : '#4a5568'}
                          strokeWidth={isSelected ? 4 : 3}
                          onClick={(e) => handleElementClick(element, e)}
                          onMouseDown={(e) => measurementTool === 'select' && handleDragStart(element, e)}
                        />
                        {/* Window cross */}
                        <Line
                          points={[x + w / 2, y, x + w / 2, y + h]}
                          stroke="#4a5568"
                          strokeWidth={2}
                        />
                        <Line
                          points={[x, y + h / 2, x + w, y + h / 2]}
                          stroke="#4a5568"
                          strokeWidth={2}
                        />
                        <Text
                          x={x + 5}
                          y={y + 5}
                          text="Window"
                          fontSize={11}
                          fill="#1a365d"
                        />
                        {/* Selection handles */}
                        {isSelected && measurementTool === 'select' && (
                          <>
                            {[
                              { handle: 'nw', cx: x, cy: y },
                              { handle: 'ne', cx: x + w, cy: y },
                              { handle: 'sw', cx: x, cy: y + h },
                              { handle: 'se', cx: x + w, cy: y + h },
                            ].map(({ handle, cx, cy }) => (
                              <Rect
                                key={handle}
                                x={cx - 5}
                                y={cy - 5}
                                width={10}
                                height={10}
                                fill="#3b82f6"
                                stroke="#fff"
                                strokeWidth={1}
                                onMouseDown={(e) => handleResizeStart(element, handle, e)}
                              />
                            ))}
                            {[
                              { handle: 'n', cx: x + w/2, cy: y },
                              { handle: 's', cx: x + w/2, cy: y + h },
                              { handle: 'w', cx: x, cy: y + h/2 },
                              { handle: 'e', cx: x + w, cy: y + h/2 },
                            ].map(({ handle, cx, cy }) => (
                              <Rect
                                key={handle}
                                x={cx - 4}
                                y={cy - 4}
                                width={8}
                                height={8}
                                fill="#3b82f6"
                                stroke="#fff"
                                strokeWidth={1}
                                onMouseDown={(e) => handleResizeStart(element, handle, e)}
                              />
                            ))}
                          </>
                        )}
                      </Group>
                    );
                  })}
                  
                  {/* Current drawing window */}
                  {currentShape && currentShape.type === 'wallwindow' && currentShape.end && (
                    <Rect
                      x={Math.min(currentShape.start.x, currentShape.end.x)}
                      y={Math.min(currentShape.start.y, currentShape.end.y)}
                      width={Math.abs(currentShape.end.x - currentShape.start.x)}
                      height={Math.abs(currentShape.end.y - currentShape.start.y)}
                      fill="rgba(135, 206, 235, 0.4)"
                      stroke="#4a90a4"
                      strokeWidth={2}
                      dash={[5, 5]}
                    />
                  )}
                  
                  {/* Existing wall products */}
                  {currentWallProducts.map((product) => {
                    const isSelected = selectedWallElement?.id === product.id;
                    const x = product.x * selectedWallData.canvasWidth;
                    const y = product.y * selectedWallData.canvasHeight;
                    const w = product.width * selectedWallData.canvasWidth;
                    const h = product.height * selectedWallData.canvasHeight;
                    const element = { ...product, elementType: 'product' };
                    
                    return (
                      <Group key={product.id}>
                        {/* Product rectangle */}
                        <Rect
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          fill={product.productColor || '#8b5cf6'}
                          stroke={isSelected ? '#3b82f6' : '#6b7280'}
                          strokeWidth={isSelected ? 4 : 3}
                          onClick={(e) => handleElementClick(element, e)}
                          onMouseDown={(e) => measurementTool === 'select' && handleDragStart(element, e)}
                        />
                        {/* Product label */}
                        <Text
                          x={x + 5}
                          y={y + 5}
                          text={product.roomName || product.productName || 'Product'}
                          fontSize={11}
                          fill="#1a365d"
                        />
                        {/* Selection handles */}
                        {isSelected && measurementTool === 'select' && (
                          <>
                            {[
                              { handle: 'nw', cx: x, cy: y },
                              { handle: 'ne', cx: x + w, cy: y },
                              { handle: 'sw', cx: x, cy: y + h },
                              { handle: 'se', cx: x + w, cy: y + h },
                            ].map(({ handle, cx, cy }) => (
                              <Rect
                                key={handle}
                                x={cx - 5}
                                y={cy - 5}
                                width={10}
                                height={10}
                                fill="#3b82f6"
                                stroke="#fff"
                                strokeWidth={1}
                                onMouseDown={(e) => handleResizeStart(element, handle, e)}
                              />
                            ))}
                            {[
                              { handle: 'n', cx: x + w/2, cy: y },
                              { handle: 's', cx: x + w/2, cy: y + h },
                              { handle: 'w', cx: x, cy: y + h/2 },
                              { handle: 'e', cx: x + w, cy: y + h/2 },
                            ].map(({ handle, cx, cy }) => (
                              <Rect
                                key={handle}
                                x={cx - 4}
                                y={cy - 4}
                                width={8}
                                height={8}
                                fill="#3b82f6"
                                stroke="#fff"
                                strokeWidth={1}
                                onMouseDown={(e) => handleResizeStart(element, handle, e)}
                                style={{ cursor: handle === 'n' || handle === 's' ? 'ns-resize' : 'ew-resize' }}
                              />
                            ))}
                          </>
                        )}
                      </Group>
                    );
                  })}
                  
                  {/* Floor line label */}
                  <Text
                    x={5}
                    y={selectedWallData.canvasHeight - 20}
                    text="Floor"
                    fontSize={12}
                    fill="#6b7280"
                  />
                  
                  {/* Ceiling line label */}
                  <Text
                    x={5}
                    y={5}
                    text="Ceiling"
                    fontSize={12}
                    fill="#6b7280"
                  />
                </Layer>
              </Stage>
              
              {/* Wall canvas footer */}
              <div className="bg-gray-100 px-4 py-2 border-t text-xs text-muted-foreground">
                <span>Grid: 1 meter squares | Drag to paint areas</span>
              </div>
            </div>
          </div>
        </div>

        {/* Side Panel */}
        <ResponsiveSidePanel className="min-h-0 shrink-0 overflow-y-auto border-l border-border bg-card lg:w-80" label="Settings">
          {/* Wall selector */}
          <div className="p-4 border-b border-border">
            <h3 className="font-semibold mb-3">Select Wall</h3>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {allWalls.map((wall, idx) => (
                <button
                  key={`${wall.measurementId}-${wall.wallIndex}`}
                  onClick={() => openWallView(wall)}
                  className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors ${
                    selectedWallData.measurementId === wall.measurementId && 
                    selectedWallData.wallIndex === wall.wallIndex
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary hover:bg-secondary/80'
                  }`}
                >
                  <div className="font-medium">{wall.roomName} - Wall {wall.wallIndex + 1}</div>
                  <div className="text-xs opacity-80">
                    {wall.length.toFixed(2)}m × {wall.height.toFixed(2)}m
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Paint areas on this wall */}
          <div className="p-4 border-b border-border">
            <h3 className="font-semibold mb-3 flex items-center gap-2">
              <Paintbrush className="w-4 h-4" />
              Paint Areas ({currentWallPaints.length})
            </h3>
            {currentWallPaints.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No paint areas yet. Select the Paint tool and drag on the wall.
              </p>
            ) : (
              <div className="space-y-2">
                {currentWallPaints.map((paint, idx) => (
                  <div key={paint.id} className="flex items-center gap-2 p-2 bg-secondary rounded-md">
                    <input
                      type="color"
                      value={paint.color}
                      onChange={(e) => updateWallPaintColor(paint.id, e.target.value)}
                      className="w-8 h-8 rounded cursor-pointer"
                    />
                    <div className="flex-1 text-sm">
                      <div>Paint {idx + 1}</div>
                      <div className="text-xs text-muted-foreground">
                        {(paint.widthMeters || 0).toFixed(2)}m × {(paint.heightMeters || 0).toFixed(2)}m
                      </div>
                      <div className="text-xs mt-1">
                        <button
                          onClick={() => updateWallPaintSide(paint.id, paint.wallSide === 'outer' ? 'inner' : 'outer')}
                          className={`px-2 py-0.5 rounded text-xs ${
                            (paint.wallSide || 'inner') === 'inner'
                              ? 'bg-orange-100 text-orange-700'
                              : 'bg-blue-100 text-blue-700'
                          }`}
                        >
                          {(paint.wallSide || 'inner') === 'inner' ? '↗ Outer' : '↙ Inner'}
                        </button>
                      </div>
                    </div>
                    <button
                      onClick={() => deleteWallPaint(paint.id)}
                      className="p-1 hover:bg-destructive/10 hover:text-destructive rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Wall Tiles on this wall */}
          <div className="p-4 border-b border-border">
            <h3 className="font-semibold mb-3 flex items-center gap-2">
              <Grid3X3 className="w-4 h-4" />
              Wall Tiles ({currentWallTiles.length})
            </h3>
            {currentWallTiles.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No tiles yet. Select the Tile tool and drag on the wall.
              </p>
            ) : (
              <div className="space-y-2">
                {currentWallTiles.map((tile, idx) => (
                  <div key={tile.id} className="flex items-center gap-2 p-2 bg-secondary rounded-md">
                    <input
                      type="color"
                      value={tile.color || '#e5e7eb'}
                      onChange={(e) => updateWallTileColor(tile.id, e.target.value)}
                      className="w-8 h-8 rounded cursor-pointer"
                    />
                    <div className="flex-1 text-sm">
                      <div>Tile {idx + 1}</div>
                      <div className="text-xs text-muted-foreground">
                        {(tile.widthMeters || 0).toFixed(2)}m × {(tile.heightMeters || 0).toFixed(2)}m
                      </div>
                    </div>
                    <button
                      onClick={() => deleteWallTile(tile.id)}
                      className="p-1 hover:bg-destructive/10 hover:text-destructive rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Windows on this wall */}
          <div className="p-4 border-b border-border">
            <h3 className="font-semibold mb-3 flex items-center gap-2">
              <PanelTop className="w-4 h-4" />
              Windows ({currentWallWindows.length})
            </h3>
            {currentWallWindows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No windows yet. Select the Window tool and drag on the wall.
              </p>
            ) : (
              <div className="space-y-2">
                {currentWallWindows.map((win, idx) => (
                  <div key={win.id} className="flex items-center gap-2 p-2 bg-secondary rounded-md">
                    <div className="w-8 h-8 rounded bg-sky-200 border-2 border-slate-500 flex items-center justify-center">
                      <PanelTop className="w-4 h-4 text-slate-600" />
                    </div>
                    <div className="flex-1 text-sm">
                      <div>Window {idx + 1}</div>
                      <div className="text-xs text-muted-foreground">
                        {(win.widthMeters || 0).toFixed(2)}m × {(win.heightMeters || 0).toFixed(2)}m
                      </div>
                    </div>
                    <button
                      onClick={() => deleteWallWindow(win.id)}
                      className="p-1 hover:bg-destructive/10 hover:text-destructive rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Products on this wall */}
          <div className="p-4 border-b border-border">
            <h3 className="font-semibold mb-3 flex items-center gap-2">
              <Package className="w-4 h-4" />
              Products ({currentWallProducts.length})
            </h3>
            {currentWallProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No products yet. Select the Product tool and click on the wall.
              </p>
            ) : (
              <div className="space-y-3">
                {currentWallProducts.map((product, idx) => (
                  <div key={product.id} className="p-3 bg-secondary rounded-md">
                    <div className="flex items-center gap-2 mb-2">
                      <div 
                        className="w-8 h-8 rounded border-2 border-gray-300 flex items-center justify-center"
                        style={{ backgroundColor: product.productColor || '#8b5cf6' }}
                      >
                        <Package className="w-4 h-4 text-white" />
                      </div>
                      <div className="flex-1">
                        <input
                          type="text"
                          value={product.roomName || product.productName || ''}
                          onChange={(e) => updateWallProductLabel(product.id, e.target.value)}
                          placeholder="Product label"
                          className="w-full px-2 py-1 text-sm bg-background border border-input rounded focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                      </div>
                      <button
                        onClick={() => deleteWallProduct(product.id)}
                        className="p-1 hover:bg-destructive/10 hover:text-destructive rounded"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <label className="block text-muted-foreground mb-1">Width (m)</label>
                        <input
                          type="number"
                          value={(product.widthMeters || 0).toFixed(2)}
                          onChange={(e) => {
                            const width = parseFloat(e.target.value) || 0;
                            updateWallProductDimensions(product.id, width, product.heightMeters || 0, product.productDepth || 0.1);
                          }}
                          min="0.01"
                          max="10"
                          step="0.01"
                          className="w-full px-2 py-1 bg-background border border-input rounded focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                      </div>
                      <div>
                        <label className="block text-muted-foreground mb-1">Height (m)</label>
                        <input
                          type="number"
                          value={(product.heightMeters || 0).toFixed(2)}
                          onChange={(e) => {
                            const height = parseFloat(e.target.value) || 0;
                            updateWallProductDimensions(product.id, product.widthMeters || 0, height, product.productDepth || 0.1);
                          }}
                          min="0.01"
                          max="10"
                          step="0.01"
                          className="w-full px-2 py-1 bg-background border border-input rounded focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                      </div>
                      <div>
                        <label className="block text-muted-foreground mb-1">Depth (m)</label>
                        <input
                          type="number"
                          value={(product.productDepth || 0.1).toFixed(2)}
                          onChange={(e) => {
                            const depth = parseFloat(e.target.value) || 0.1;
                            updateWallProductDimensions(product.id, product.widthMeters || 0, product.heightMeters || 0, depth);
                          }}
                          min="0.01"
                          max="2"
                          step="0.01"
                          className="w-full px-2 py-1 bg-background border border-input rounded focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Quick tips */}
          <div className="p-4">
            <h3 className="font-semibold mb-2 text-sm">Tips</h3>
            <ul className="text-xs text-muted-foreground space-y-1">
              <li>• Use Product tool to place products</li>
              <li>• Use Paint tool for wall colors</li>
              <li>• Use Tile tool for wall tiles</li>
              <li>• Use Window tool to add windows</li>
              <li>• Click to place items with predefined sizes</li>
              <li>• Switch to 3D view to see results</li>
            </ul>
          </div>
        </ResponsiveSidePanel>
      </div>
    );
  }

  // Handle 3D view
  if (viewMode === '3d') {
    const floorMeasurements = activeRoom.measurements?.floor || [];
    const elevationMeasurements = activeRoom.measurements?.walls || [];
    const floorCalibration = activeRoom.calibration?.floor;
    const wallHeight = activeRoom.wallHeight || 2.5;
    
    const handleWallHeightChange = (newHeight) => {
      updateRoom(activeRoomId, { wallHeight: parseFloat(newHeight) || 2.5 });
    };
    
    return (
      <div className="h-full flex">
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Toolbar for 3D view */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 sm:px-4 sm:py-3">
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2">
                <Box className="w-5 h-5 text-primary" />
                <span className="font-medium">3D Model View</span>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex gap-2">
                <button
                  onClick={() => setViewMode('floor')}
                  className="px-3 py-1 rounded text-sm font-medium transition-colors bg-secondary text-secondary-foreground hover:bg-secondary/80"
                >
                  Floor
                </button>
                {activeRoom?.elevationPageId && (
                  <button
                    onClick={() => setViewMode('elevation')}
                    className="px-3 py-1 rounded text-sm font-medium transition-colors bg-secondary text-secondary-foreground hover:bg-secondary/80"
                  >
                    Elevation
                  </button>
                )}
                <button
                  onClick={() => setViewMode('3d')}
                  className="px-3 py-1 rounded text-sm font-medium transition-colors bg-primary text-primary-foreground"
                >
                  3D Model
                </button>
              </div>
            </div>
          </div>

          {/* 3D Viewer */}
          <div className="flex-1 overflow-hidden">
            <ThreeViewer
              measurements={floorMeasurements}
              elevationMeasurements={elevationMeasurements}
              calibrationData={floorCalibration}
              roomName={activeRoom.name}
              wallHeight={wallHeight}
              wallPaints={activeRoom.wallPaints || []}
              wallTiles={activeRoom.wallTiles || []}
              wallWindows={activeRoom.wallWindows || []}
              wallProducts={activeRoom.wallProducts || []}
            />
          </div>
        </div>

        {/* Side Panel */}
        <ResponsiveSidePanel className="min-h-0 shrink-0 overflow-y-auto border-l border-border bg-card lg:w-80" label="Settings">
          {/* Wall Height Setting */}
          <div className="p-4 border-b border-border">
            <h3 className="font-semibold mb-3 flex items-center gap-2">
              <Box className="w-4 h-4" />
              3D Settings
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium mb-1">Wall Height (meters)</label>
                <input
                  type="number"
                  value={wallHeight}
                  onChange={(e) => handleWallHeightChange(e.target.value)}
                  min="1"
                  max="20"
                  step="0.5"
                  className="w-full px-3 py-2 bg-background border border-input rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Set the wall height for 3D model generation. This should match your elevation scale.
                </p>
              </div>
            </div>
          </div>
          
          <CalibrationPanel
            calibrationData={floorCalibration}
            onCalibrate={() => setViewMode('floor')}
          />
          {isTileMode ? (
            <TileSettingsPanel roomId={activeRoomId} />
          ) : (
            <MeasurementSummary
              mode={measurementMode}
              calibrated={Boolean(floorCalibration)}
              stats={summaryStats}
              volumeHeight={volumeHeight}
              onVolumeHeightChange={setVolumeHeight}
              paintSettings={paintSettings}
              onPaintChange={setPaintSettings}
              roofingSettings={roofingSettings}
              onRoofingChange={setRoofingSettings}
              projectName={projectName}
              areaUnit={areaUnit}
            />
          )}
        </ResponsiveSidePanel>
      </div>
    );
  }

  if (!currentPage) {
    return (
      <div className="h-full flex items-center justify-center text-muted-foreground">
        <p>No {viewMode} page selected for this room</p>
      </div>
    );
  }

  return (
    <div className="h-full flex">
      {/* Canvas Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Toolbar.
            It holds a lot: two pointer tools, calibration, four draw tools, two region markers,
            undo/redo/clear, AI Assist, and the zoom cluster. On a 1366-wide laptop (canvas =
            screen − 256 nav − 320 sidebar) that is wider than the row, and without wrapping the
            right-hand controls were simply pushed out of sight. `flex-wrap` + `gap-y-2` lets it
            reflow onto a second line instead of overflowing. */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b border-border bg-card px-2 py-2 sm:px-4 sm:py-3">
          <div className="flex flex-wrap items-center gap-2">
            <ToolButton
              active={measurementTool === 'select'}
              onClick={() => setMeasurementTool('select')}
              icon={<MousePointer className="w-4 h-4" />}
              tooltip="Select"
            />
            <ToolButton
              active={measurementTool === 'move'}
              onClick={() => setMeasurementTool('move')}
              icon={<Move className="w-4 h-4" />}
              tooltip="Move"
            />
            <div className="w-px h-6 bg-border"></div>
            <ToolButton
              active={measurementTool === 'calibration'}
              onClick={() => setMeasurementTool('calibration')}
              icon={<Ruler className="w-4 h-4" />}
              tooltip="Calibrate Scale"
            />
            {viewMode === 'floor' && (
              <ToolButton
                active={measurementTool === 'blueprintarea'}
                onClick={() => setMeasurementTool('blueprintarea')}
                icon={<MapPin className="w-4 h-4" />}
                tooltip={blueprintBoundary ? 'Redraw Blueprint Area' : 'Mark Blueprint Area'}
              />
            )}
            {viewMode === 'floor' && blueprintBoundary && (
              <ToolButton
                active={false}
                onClick={() => {
                  if (confirm('Delete the blueprint area boundary?')) {
                    setBlueprintBoundary(null);
                    setIsDraggingBoundary(false);
                    if (measurementTool === 'blueprintarea') setMeasurementTool('select');
                  }
                }}
                icon={<Trash2 className="w-4 h-4" />}
                tooltip="Delete Blueprint Area"
              />
            )}
            <div className="w-px h-6 bg-border"></div>
            {/* Draw tools, gated by the selected Measurement Type (`toolFitsMode`) so the
                toolbar only ever offers what the current type can measure. Area keeps exactly
                the tools it has always had; Length shows the one tool it needs. */}
            {toolFitsMode('rectangle', measurementMode) && (
              <ToolButton
                active={measurementTool === 'rectangle'}
                onClick={() => setMeasurementTool('rectangle')}
                icon={<Square className="w-4 h-4" />}
                tooltip="Rectangle (Space Boundary)"
              />
            )}
            {toolFitsMode('tilemarker', measurementMode) && (
              <ToolButton
                active={measurementTool === 'tilemarker'}
                onClick={() => setMeasurementTool('tilemarker')}
                icon={<Shapes className="w-4 h-4" />}
                tooltip="Tile Marker (Tile Area)"
              />
            )}
            {toolFitsMode('polygon', measurementMode) && (
              <ToolButton
                active={measurementTool === 'polygon'}
                onClick={() => setMeasurementTool('polygon')}
                icon={<Pentagon className="w-4 h-4" />}
                tooltip="Polygon (Space Boundary)"
              />
            )}
            {/* Length: the same click-click-click interaction as Polygon, finished instead of
                closed. Lets the user trace only the walls they need — an exterior run, a fence
                line — without inventing a room to get a perimeter out of. */}
            {toolFitsMode('line', measurementMode) && (
              <ToolButton
                active={measurementTool === 'line'}
                onClick={() => setMeasurementTool('line')}
                icon={<Spline className="w-4 h-4" />}
                tooltip="Length (Wall / Open Path) — click each corner, double-click or Enter to finish"
              />
            )}
            {/* Finishing is a gesture (double-click / Enter), but a visible control makes it
                discoverable and gives touch users a target. Only present mid-draw. */}
            {currentShape?.isLine && currentShape.points.length >= 2 && (
              <ToolButton
                active={false}
                onClick={finalizeLine}
                icon={<Check className="w-4 h-4 text-emerald-600" />}
                tooltip="Finish path (Enter)"
              />
            )}
            {toolFitsMode('tilepolygon', measurementMode) && (
              <ToolButton
                active={measurementTool === 'tilepolygon'}
                onClick={() => setMeasurementTool('tilepolygon')}
                icon={<Hexagon className="w-4 h-4" />}
                tooltip="Tile Polygon (Tile Area)"
              />
            )}
            {toolFitsMode('exclusion', measurementMode) && (
              <ToolButton
                active={measurementTool === 'exclusion'}
                onClick={() => setMeasurementTool('exclusion')}
                icon={<Minus className="w-4 h-4" />}
                tooltip="Exclusion Area (subtracted from net)"
              />
            )}
            {(toolFitsMode('product', measurementMode) || toolFitsMode('paint', measurementMode)) && (
              <>
                <div className="w-px h-6 bg-border"></div>
                <ToolButton
                  active={measurementTool === 'product'}
                  onClick={() => setMeasurementTool('product')}
                  icon={<Package className="w-4 h-4" />}
                  tooltip={activeProduct ? `Place Product: ${activeProduct.name}` : "Product (Select in Products tab first)"}
                />
                <ToolButton
                  active={measurementTool === 'paint'}
                  onClick={() => setMeasurementTool('paint')}
                  icon={<Paintbrush className="w-4 h-4" />}
                  tooltip="Paint Area"
                />
              </>
            )}
            <div className="w-px h-6 bg-border"></div>
            <ToolButton
              onClick={undo}
              disabled={historyStep <= 0}
              icon={<Undo className="w-4 h-4" />}
              tooltip="Undo"
            />
            <ToolButton
              onClick={redo}
              disabled={historyStep >= history.length - 1}
              icon={<Redo className="w-4 h-4" />}
              tooltip="Redo"
            />
            <ToolButton
              onClick={() => {
                if (confirm('Clear all measurements?')) {
                  setMeasurements([]);
                  saveMeasurements([]);
                }
              }}
              icon={<Trash2 className="w-4 h-4" />}
              tooltip="Clear All"
            />

            {/* AI Assist (TASK 9) — opens the review panel. It does NOT run an analysis and it
                does NOT create anything: the panel proposes, the user approves. Marking the
                blueprint/legend areas first makes the analysis better but is not required, so
                this is not gated on them the way the old one-shot Auto Detect was. */}
            {viewMode === 'floor' && (
              <>
                <div className="w-px h-6 bg-border" />
                <button
                  onClick={() => setAiOpen((v) => !v)}
                  className={`flex items-center gap-2 rounded px-3 py-1.5 text-sm font-medium transition-colors ${
                    aiOpen
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-gradient-to-r from-purple-500 to-blue-500 text-white hover:from-purple-600 hover:to-blue-600'
                  }`}
                  title="AI Assist — detect the legend, propose space boundaries, and review them before anything is created"
                >
                  <Sparkles className="h-4 w-4" />
                  AI Assist
                  {assist.proposals.length > 0 && (
                    <span className="rounded-full bg-white/25 px-1.5 text-xs font-bold">
                      {assist.proposals.length}
                    </span>
                  )}
                </button>
              </>
            )}

            {viewMode === 'floor' && blueprintBoundary && (
              <>
                <div className="w-px h-6 bg-border"></div>
                <button
                  onClick={() => setBlueprintBoundary(null)}
                  className="px-2 py-1.5 rounded text-sm font-medium transition-colors bg-secondary text-secondary-foreground hover:bg-secondary/80"
                  title="Clear blueprint boundary"
                >
                  Clear Boundary
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {/* Snapping controls (Sprint 2): master toggle + per-type toggles. */}
            <div className="flex items-center gap-1 rounded-md border border-border px-1.5 py-1">
              <button
                onClick={() => setSnapEnabled((v) => !v)}
                title={snapEnabled ? 'Snapping on' : 'Snapping off'}
                className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium transition-colors ${
                  snapEnabled ? 'bg-amber-100 text-amber-700' : 'text-muted-foreground hover:bg-accent'
                }`}
              >
                <Magnet className="h-3.5 w-3.5" />
                Snap
              </button>
              {snapEnabled &&
                [
                  { key: 'endpoint', label: 'End' },
                  { key: 'intersection', label: 'Int' },
                  { key: 'edge', label: 'Edge' },
                ].map((s) => (
                  <button
                    key={s.key}
                    onClick={() => setSnapSettings((prev) => ({ ...prev, [s.key]: !prev[s.key] }))}
                    title={`Snap to ${s.key}`}
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                      snapSettings[s.key]
                        ? 'bg-primary/10 text-primary'
                        : 'text-muted-foreground hover:bg-accent'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
            </div>

            <div className="flex shrink-0 gap-2">
              <button
                onClick={() => setViewMode('floor')}
                className={`px-3 py-1 rounded text-sm font-medium transition-colors ${
                  viewMode === 'floor'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                }`}
              >
                Floor
              </button>
              {/* Only offer the Elevation view when the space actually has an elevation
                  drawing (Task 11: only display available drawing types). */}
              {activeRoom?.elevationPageId && (
                <button
                  onClick={() => setViewMode('elevation')}
                  className={`px-3 py-1 rounded text-sm font-medium transition-colors ${
                    viewMode === 'elevation'
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                  }`}
                >
                  Elevation
                </button>
              )}
              <button
                onClick={() => setViewMode('3d')}
                className={`px-3 py-1 rounded text-sm font-medium transition-colors flex items-center gap-1 whitespace-nowrap ${
                  viewMode === '3d'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                }`}
              >
                <Box className="w-4 h-4" />
                3D Model
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                onClick={() => handleZoom(-0.1)}
                className="p-2 hover:bg-accent rounded transition-colors"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-sm font-medium w-12 text-center">
                {Math.round(scale * 100)}%
              </span>
              <button
                onClick={() => handleZoom(0.1)}
                className="p-2 hover:bg-accent rounded transition-colors"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Canvas */}
        <div ref={containerRef} className="flex-1 bg-muted overflow-hidden relative">
          <div className="absolute bottom-4 right-4 z-10 bg-card border border-border rounded-md px-4 py-2 space-y-1">
            <div className="text-sm font-medium">
              Net Area: <span className="text-blue-600 font-bold">{summaryStats.netArea.toFixed(2)} m²</span>
            </div>
            {summaryStats.excludedArea > 0 && (
              <div className="text-xs text-muted-foreground">
                Excluded: <span className="font-semibold text-red-600">{summaryStats.excludedArea.toFixed(2)} m²</span>
              </div>
            )}
            {measurementMode === 'volume' && (
              <div className="text-sm font-medium">
                Volume: <span className="text-green-600 font-bold">{(summaryStats.netArea * (Number(volumeHeight) || 0)).toFixed(2)} m³</span>
              </div>
            )}
            {isTileMode && tileArea > 0 && (
              <div className="text-sm font-medium">
                Tile Area: <span className="text-green-600 font-bold">{tileArea.toFixed(2)} m²</span>
              </div>
            )}
          </div>

          <Stage
            ref={stageRef}
            width={containerRef.current?.offsetWidth || 800}
            height={containerRef.current?.offsetHeight || 600}
            scaleX={scale}
            scaleY={scale}
            x={stagePos.x}
            y={stagePos.y}
            onMouseDown={handleStageMouseDown}
            onMouseMove={
              measurementTool === 'rectangle' || measurementTool === 'tilemarker'
                ? handleRectangleMove
                : measurementTool === 'blueprintarea'
                  ? handleBlueprintAreaMove
                  : measurementTool === 'paint'
                    ? handlePaintMove
                    : measurementTool === 'calibration'
                        ? handleCalibrationMove
                        : handlePolygonMove
            }
            onMouseUp={handleStageMouseUp}
            onClick={handleStageClick}
            onDblClick={handleStageDblClick}
            onWheel={handleWheel}
            draggable={(measurementTool === 'select' || measurementTool === 'move') && !isDraggingPoint && !isDraggingGroup && !isDraggingBoundary}
            onDragEnd={(e) => {
              if (!isDraggingPoint && !isDraggingGroup && !isDraggingBoundary && e.target === e.target.getStage()) {
                setStagePos({
                  x: e.target.x(),
                  y: e.target.y(),
                });
              }
            }}
          >
            <Layer>
              {/* Render background image */}
              {image && <KonvaImage image={image} />}

              {/* Blueprint boundary FILL — behind measurements and non-interactive, so shapes
                  inside stay clickable. The interactive border + resize handles are drawn on
                  TOP after the measurements (see the editable-boundary block below). */}
              {blueprintBoundary && (
                <>
                  <Rect
                    x={blueprintBoundary.x}
                    y={blueprintBoundary.y}
                    width={blueprintBoundary.width}
                    height={blueprintBoundary.height}
                    fill="rgba(168, 85, 247, 0.05)"
                    listening={false}
                  />
                  <Text
                    x={blueprintBoundary.x + 10 / scale}
                    y={blueprintBoundary.y - 22 / scale}
                    text="Blueprint Area"
                    fontSize={14 / scale}
                    fill="#a855f7"
                    fontStyle="bold"
                    listening={false}
                  />
                </>
              )}

              {/* Render saved measurements */}
              {measurements.map((measurement) => {
                // Calculate center point for label
                const centerX = measurement.points.reduce((sum, p) => sum + p.x, 0) / measurement.points.length;
                const centerY = measurement.points.reduce((sum, p) => sum + p.y, 0) / measurement.points.length;
                // Open path (a wall run) vs closed ring (a space). Everything below is shared;
                // only the wrap edge, the fill and the reported figure differ.
                const line = isLine(measurement);
                const selected = selectedMeasurementId === measurement.id;
                // How this measurement is drawn — stroke, shading, label and its colour — comes
                // from the shared rulebook (utils/measurementStyle), so the per-Space PDF export
                // draws exactly the same picture. See that module for the rules themselves.
                const style = measurementStyle(measurement, { selected });
                const catColor = style.element.color;
                const label = style.label;
                const mpp = calibrationData ? calibrationData.mmPerPixel / 1000 : null;

                // A length measurement keeps its per-segment labels permanently — its segments
                // ARE the deliverable. A space polygon shows them only while selected, so the
                // existing Area workflow looks exactly as it always has until you inspect one.
                const showSegments = line || selected;
                const totalLengthM = mpp
                  ? pathLengthM(measurement.points, mpp, isClosed(measurement))
                  : 0;

                return (
                  <Group
                    key={measurement.id}
                    draggable={measurementTool === 'move'}
                    onDragStart={(e) => {
                      if (measurementTool === 'move') {
                        setIsDraggingGroup(true);
                        // Store initial group position
                        setDragStartPos({ x: 0, y: 0 });
                      }
                    }}
                    onDragEnd={(e) => {
                      if (measurementTool === 'move' && isDraggingGroup) {
                        // Get the final position of the dragged group
                        const groupPos = e.target.position();
                        const dx = groupPos.x / scale;
                        const dy = groupPos.y / scale;
                        
                        // Update measurement points based on drag distance
                        const newPoints = measurement.points.map(p => ({
                          x: p.x + dx,
                          y: p.y + dy
                        }));
                        
                        const updatedMeasurements = measurements.map(m =>
                          m.id === measurement.id ? { ...m, points: newPoints } : m
                        );
                        setMeasurements(updatedMeasurements);
                        
                        // Reset group position to origin
                        e.target.position({ x: 0, y: 0 });
                        setIsDraggingGroup(false);
                        setDragStartPos(null);
                        saveMeasurements(updatedMeasurements);
                        addToHistory(updatedMeasurements);
                      }
                    }}
                  >
                    <Line
                      points={measurement.points.flatMap((p) => [p.x, p.y])}
                      // An open path must not close: the wrap edge is neither drawn nor measured.
                      closed={!line}
                      stroke={style.strokeColor}
                      strokeWidth={style.strokeWidth / scale}
                      lineCap={line ? 'round' : undefined}
                      lineJoin={line ? 'round' : undefined}
                      fill={style.fillColor}
                      dash={style.dashed ? [6 / scale, 4 / scale] : undefined}
                      // An unfilled line is hard to hit exactly; give it a generous invisible
                      // hit area so selecting a wall doesn't become a pixel-hunt.
                      hitStrokeWidth={line ? 12 / scale : undefined}
                      onClick={(e) => {
                        if (measurementTool === 'select' || measurementTool === 'move') {
                          e.cancelBubble = true;
                          // If this polygon is already selected, a click on its edge inserts a
                          // new vertex there; otherwise the click just selects it.
                          if (
                            measurementTool === 'select' &&
                            selectedMeasurementId === measurement.id
                          ) {
                            const stage = e.target.getStage();
                            const pos = stage.getPointerPosition();
                            insertVertexOnEdgeAt(measurement.id, {
                              x: (pos.x - stagePos.x) / scale,
                              y: (pos.y - stagePos.y) / scale,
                            });
                          } else {
                            setSelectedMeasurementId(measurement.id);
                          }
                        }
                      }}
                      onDblClick={(e) => {
                        // Double-click enters edit mode (select + switch to the select tool) —
                        // but ONLY while a navigation tool is active. While the user is drawing,
                        // a double-click means "finish this shape": swallowing it here would
                        // abandon the path in progress and silently switch tools, which is easy
                        // to trigger since a wall run usually ends on top of other geometry.
                        if (measurementTool !== 'select' && measurementTool !== 'move') return;
                        e.cancelBubble = true;
                        setMeasurementTool('select');
                        setSelectedMeasurementId(measurement.id);
                      }}
                      onContextMenu={(e) => {
                        e.evt.preventDefault();
                        e.cancelBubble = true;
                        setSelectedMeasurementId(measurement.id);
                        setContextMenu({
                          measurementId: measurement.id,
                          screenX: e.evt.clientX,
                          screenY: e.evt.clientY,
                        });
                      }}
                    />

                    {/* Measurement label (name, coloured by category) */}
                    {label && (
                      <Text
                        x={centerX}
                        y={centerY}
                        text={label}
                        fontSize={14 / scale}
                        fill={style.labelColor}
                        fontStyle="bold"
                        align="center"
                        verticalAlign="middle"
                        offsetX={label.length * 3.5 / scale}
                      />
                    )}

                    {/* Per-segment lengths — recomputed from the live points, so dragging a
                        vertex moves and updates every label with no extra bookkeeping. */}
                    {showSegments && !measurement.isProduct && !measurement.isPaint && (
                      <SegmentLabels
                        points={measurement.points}
                        meterPerPixel={mpp}
                        closed={isClosed(measurement)}
                        scale={scale}
                        areaUnit={areaUnit}
                        color={catColor}
                      />
                    )}

                    {/* A length measurement's total, pinned past its last vertex so it never
                        sits on top of the segment labels. This is the headline figure for a
                        wall run — the equivalent of the area shown inside a space. */}
                    {line && mpp > 0 && measurement.points.length >= 2 && (
                      <Text
                        x={measurement.points[measurement.points.length - 1].x + 10 / scale}
                        y={measurement.points[measurement.points.length - 1].y + 10 / scale}
                        text={`Σ ${formatDistance(totalLengthM, areaUnit)}`}
                        fontSize={13 / scale}
                        fill={catColor}
                        fontStyle="bold"
                        listening={false}
                      />
                    )}

                    {/* Draggable corner points */}
                    {measurement.points.map((point, idx) => {
                      const isHovered = hoveredPointIndex === idx && selectedMeasurementId === measurement.id;
                      
                      return (
                        <Circle
                          key={idx}
                          x={point.x}
                          y={point.y}
                          radius={isHovered ? 12 / scale : (selectedMeasurementId === measurement.id ? 8 / scale : (measurementTool === 'select' ? 6 / scale : 4 / scale))}
                          fill={
                            isHovered 
                              ? '#fbbf24'
                              : measurement.isExclusion 
                                ? '#ef4444' 
                                : measurement.isTileMarker 
                                  ? '#10b981' 
                                  : measurement.isProduct
                                    ? (measurement.productColor || '#8b5cf6')
                                    : measurement.isPaint
                                      ? (measurement.paintColor || '#ef4444')
                                      // A path's vertices belong to its stroke — the stroke IS
                                      // the measurement, so blue handles on an orange run would
                                      // read as two objects. A space keeps its blue handles
                                      // against a shaded fill, exactly as before.
                                      : line
                                        ? catColor
                                        : '#3b82f6'
                          }
                          stroke="#ffffff"
                          strokeWidth={isHovered ? 4 / scale : (selectedMeasurementId === measurement.id ? 3 / scale : (measurementTool === 'select' ? 2 / scale : 0))}
                        draggable={measurementTool === 'select'}
                        // Constrain the drag to snapped positions the idiomatic Konva way
                        // (jitter-free): the handle can only land on a snap target. `pos` is in
                        // absolute/screen space; convert to image space, snap, convert back.
                        dragBoundFunc={(pos) => {
                          if (measurementTool !== 'select' || !snapEnabled) return pos;
                          const img = { x: (pos.x - stagePos.x) / scale, y: (pos.y - stagePos.y) / scale };
                          const snap = findSnap(img, snapSources(measurement.id), snapTolerance(), snapSettings);
                          if (!snap) return pos;
                          return { x: snap.point.x * scale + stagePos.x, y: snap.point.y * scale + stagePos.y };
                        }}
                        onClick={(e) => {
                          if (measurementTool === 'select') {
                            e.cancelBubble = true;
                            setSelectedMeasurementId(measurement.id);
                          }
                        }}
                        onDragStart={(e) => {
                          if (measurementTool === 'select') {
                            setIsDraggingPoint(true);
                          }
                        }}
                        onDragMove={(e) => {
                          if (measurementTool === 'select') {
                            // Position is already snap-constrained by dragBoundFunc; read it,
                            // update the ring live (real-time area), and show the snap marker.
                            const snapped = { x: e.target.x(), y: e.target.y() };
                            updateSnapIndicator(snapped, measurement.id);
                            const newPoints = [...measurement.points];
                            newPoints[idx] = snapped;

                            const updatedMeasurements = measurements.map(m =>
                              m.id === measurement.id ? { ...m, points: newPoints } : m
                            );
                            setMeasurements(updatedMeasurements);
                          }
                        }}
                        onDragEnd={() => {
                          if (measurementTool === 'select') {
                            setIsDraggingPoint(false);
                            setSnapIndicator(null);
                            // Round the final vertex to remove sub-pixel drift, then persist.
                            const rounded = measurements.map((m) =>
                              m.id === measurement.id
                                ? { ...m, points: m.points.map((p) => roundPoint(p, 2)) }
                                : m
                            );
                            setMeasurements(rounded);
                            saveMeasurements(rounded);
                            addToHistory(rounded);
                          }
                        }}
                      />
                    );
                    })}
                    
                    {/* Hidden wall indicators - render dashed red lines for walls marked as hidden */}
                    {(measurement.hiddenWalls || []).map((edgeIndex) => {
                      const start = measurement.points[edgeIndex];
                      const end = measurement.points[(edgeIndex + 1) % measurement.points.length];
                      
                      return (
                        <Line
                          key={`hidden-${edgeIndex}`}
                          points={[start.x, start.y, end.x, end.y]}
                          stroke="#ef4444"
                          strokeWidth={3 / scale}
                          dash={[8 / scale, 4 / scale]}
                          opacity={0.8}
                        />
                      );
                    })}
                    
                    {/* Hovered wall indicator - highlight the edge being hovered in sidebar */}
                    {hoveredWallIndex !== null && selectedMeasurementId === measurement.id && (
                      (() => {
                        const start = measurement.points[hoveredWallIndex];
                        const end = measurement.points[(hoveredWallIndex + 1) % measurement.points.length];
                        
                        return (
                          <Line
                            points={[start.x, start.y, end.x, end.y]}
                            stroke="#fbbf24"
                            strokeWidth={5 / scale}
                            opacity={1}
                          />
                        );
                      })()
                    )}
                  </Group>
                );
              })}

              {/* Editable blueprint boundary (Task 5) — drawn ON TOP so its border + corner
                  handles are always grabbable. Drag the dashed border to MOVE; drag a corner
                  to RESIZE (opposite corner stays fixed, never inverts). Editing is enabled in
                  the Select tool; the interior is click-through so shapes inside stay usable. */}
              {blueprintBoundary && (
                <>
                  <Rect
                    x={blueprintBoundary.x}
                    y={blueprintBoundary.y}
                    width={blueprintBoundary.width}
                    height={blueprintBoundary.height}
                    stroke="#a855f7"
                    strokeWidth={3 / scale}
                    dash={[10 / scale, 5 / scale]}
                    fillEnabled={false}
                    hitStrokeWidth={16 / scale}
                    draggable={measurementTool === 'select'}
                    onMouseEnter={(e) => {
                      if (measurementTool !== 'select') return;
                      const s = e.target.getStage();
                      if (s) s.container().style.cursor = 'move';
                    }}
                    onMouseLeave={(e) => {
                      const s = e.target.getStage();
                      if (s) s.container().style.cursor = 'default';
                    }}
                    onDragStart={() => setIsDraggingBoundary(true)}
                    onDragMove={(e) =>
                      setBlueprintBoundary({
                        ...blueprintBoundary,
                        x: e.target.x(),
                        y: e.target.y(),
                      })
                    }
                    onDragEnd={(e) => {
                      setBlueprintBoundary({
                        ...blueprintBoundary,
                        x: e.target.x(),
                        y: e.target.y(),
                      });
                      setIsDraggingBoundary(false);
                    }}
                  />

                  {measurementTool === 'select' &&
                    RECT_HANDLES.map((corner) => {
                      const hp = handlePoint(blueprintBoundary, corner);
                      const half = 6 / scale;
                      const cursor =
                        corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize';
                      const commit = (e) => {
                        const img = { x: e.target.x() + half, y: e.target.y() + half };
                        setBlueprintBoundary(resizeRect(blueprintBoundary, corner, img));
                      };
                      return (
                        <Rect
                          key={`bh-${corner}`}
                          x={hp.x - half}
                          y={hp.y - half}
                          width={half * 2}
                          height={half * 2}
                          fill="#ffffff"
                          stroke="#a855f7"
                          strokeWidth={2 / scale}
                          draggable
                          onMouseEnter={(e) => {
                            const s = e.target.getStage();
                            if (s) s.container().style.cursor = cursor;
                          }}
                          onMouseLeave={(e) => {
                            const s = e.target.getStage();
                            if (s) s.container().style.cursor = 'default';
                          }}
                          onDragStart={() => setIsDraggingBoundary(true)}
                          onDragMove={commit}
                          onDragEnd={(e) => {
                            commit(e);
                            setIsDraggingBoundary(false);
                          }}
                        />
                      );
                    })}
                </>
              )}

              {/* Render current shape being drawn */}
              {currentShape && currentShape.type === 'calibration' && (
                <>
                  {currentShape.points.map((point, idx) => (
                    <Circle key={idx} x={point.x} y={point.y} radius={5 / scale} fill="#10b981" />
                  ))}
                  {/* Live preview line + pixel length from the first point to the cursor. */}
                  {currentShape.points.length === 1 && currentShape.previewPoint && (
                    <>
                      <Line
                        points={[
                          currentShape.points[0].x,
                          currentShape.points[0].y,
                          currentShape.previewPoint.x,
                          currentShape.previewPoint.y,
                        ]}
                        stroke="#10b981"
                        strokeWidth={2 / scale}
                        dash={[6 / scale, 4 / scale]}
                      />
                      <Text
                        x={currentShape.previewPoint.x + 8 / scale}
                        y={currentShape.previewPoint.y}
                        text={`${Math.round(calculateDistance(currentShape.points[0], currentShape.previewPoint))} px`}
                        fontSize={13 / scale}
                        fill="#10b981"
                        fontStyle="bold"
                      />
                    </>
                  )}
                  {currentShape.points.length === 2 && (
                    <Line
                      points={currentShape.points.flatMap((p) => [p.x, p.y])}
                      stroke="#10b981"
                      strokeWidth={2 / scale}
                    />
                  )}
                </>
              )}

              {currentShape && currentShape.type === 'rectangle' && currentShape.end && (
                <Rect
                  x={Math.min(currentShape.start.x, currentShape.end.x)}
                  y={Math.min(currentShape.start.y, currentShape.end.y)}
                  width={Math.abs(currentShape.end.x - currentShape.start.x)}
                  height={Math.abs(currentShape.end.y - currentShape.start.y)}
                  stroke="#3b82f6"
                  strokeWidth={2 / scale}
                  fill="rgba(59, 130, 246, 0.2)"
                />
              )}

              {/* Blueprint area being drawn */}
              {currentShape && currentShape.type === 'blueprintarea' && currentShape.end && (
                <Rect
                  x={Math.min(currentShape.start.x, currentShape.end.x)}
                  y={Math.min(currentShape.start.y, currentShape.end.y)}
                  width={Math.abs(currentShape.end.x - currentShape.start.x)}
                  height={Math.abs(currentShape.end.y - currentShape.start.x)}
                  stroke="#a855f7"
                  strokeWidth={3 / scale}
                  dash={[10 / scale, 5 / scale]}
                  fill="rgba(168, 85, 247, 0.1)"
                />
              )}

              {/* Product area being drawn */}
              {currentShape && currentShape.type === 'product' && currentShape.end && (
                <Rect
                  x={Math.min(currentShape.start.x, currentShape.end.x)}
                  y={Math.min(currentShape.start.y, currentShape.end.y)}
                  width={Math.abs(currentShape.end.x - currentShape.start.x)}
                  height={Math.abs(currentShape.end.y - currentShape.start.y)}
                  stroke={currentShape.product?.color || '#8b5cf6'}
                  strokeWidth={3 / scale}
                  fill={`${currentShape.product?.color || '#8b5cf6'}33`}
                />
              )}

              {/* Paint area being drawn */}
              {currentShape && currentShape.type === 'paint' && currentShape.end && (
                <Rect
                  x={Math.min(currentShape.start.x, currentShape.end.x)}
                  y={Math.min(currentShape.start.y, currentShape.end.y)}
                  width={Math.abs(currentShape.end.x - currentShape.start.x)}
                  height={Math.abs(currentShape.end.y - currentShape.start.y)}
                  stroke="#ef4444"
                  strokeWidth={3 / scale}
                  dash={[6 / scale, 4 / scale]}
                  fill="rgba(239, 68, 68, 0.2)"
                />
              )}

              {currentShape && currentShape.type === 'polygon' && (() => {
                // Draw in the colour the finished measurement will be, so a path reads as a
                // length from the first click — same distinction the canvas keeps afterwards.
                const drawColor = currentShape.isTilePolygon
                  ? '#10b981'
                  : currentShape.isLine
                    ? LENGTH_COLOR
                    : '#3b82f6';
                const pts = currentShape.points;
                const last = pts[pts.length - 1];
                const preview = currentShape.previewPoint;
                const mpp = calibrationData ? calibrationData.mmPerPixel / 1000 : null;

                // Live figures for the segment being drawn. `placed` is everything committed so
                // far; the rubber-band segment to the cursor is added on top, so the running
                // total already includes the point about to be placed — what the user is
                // deciding about is the number they can see.
                const placedM = mpp ? pathLengthM(pts, mpp, false) : 0;
                const currentM = mpp && preview && last ? pointDistance(last, preview) * mpp : 0;
                const runningM = placedM + currentM;

                return (
                  <>
                    <Line
                      points={pts.flatMap((p) => [p.x, p.y])}
                      stroke={drawColor}
                      strokeWidth={(currentShape.isLine ? 3 : 2) / scale}
                      lineCap={currentShape.isLine ? 'round' : undefined}
                      lineJoin={currentShape.isLine ? 'round' : undefined}
                    />
                    {pts.map((point, idx) => (
                      <Circle key={idx} x={point.x} y={point.y} radius={4 / scale} fill={drawColor} />
                    ))}

                    {/* Lengths of the segments already placed — they stay on screen as the path
                        grows, so the user can check the run so far without finishing it. */}
                    <SegmentLabels
                      points={pts}
                      meterPerPixel={mpp}
                      closed={false}
                      scale={scale}
                      areaUnit={areaUnit}
                      color={drawColor}
                    />

                    {/* Preview line from last point to cursor */}
                    {preview && pts.length > 0 && (
                      <Line
                        points={[last.x, last.y, preview.x, preview.y]}
                        stroke={drawColor}
                        strokeWidth={1 / scale}
                        dash={[5 / scale, 5 / scale]}
                      />
                    )}

                    {/* Current Segment / Running Total, parked by the cursor. Shown for paths
                        AND polygons: knowing the wall length you are about to commit is useful
                        whichever kind of measurement you are drawing. */}
                    {preview && mpp > 0 && (
                      <Text
                        x={preview.x + 14 / scale}
                        y={preview.y + 14 / scale}
                        text={`Current Segment:\n${formatDistance(currentM, areaUnit)}\n\nRunning Total:\n${formatDistance(runningM, areaUnit)}`}
                        fontSize={12 / scale}
                        lineHeight={1.3}
                        fill={drawColor}
                        fontStyle="bold"
                        listening={false}
                      />
                    )}
                  </>
                );
              })()}

              {/* Calibration line display */}
              {calibrationData && calibrationData.line && (
                <Line
                  points={calibrationData.line.flatMap((p) => [p.x, p.y])}
                  stroke="#10b981"
                  strokeWidth={2 / scale}
                  dash={[10 / scale, 5 / scale]}
                />
              )}

              {/* Snap indicator — a small marker showing where the next point will land, and
                  its snap type (endpoint = square, intersection = X, edge = diamond). */}
              {snapIndicator && (
                <Group listening={false}>
                  <Circle
                    x={snapIndicator.x}
                    y={snapIndicator.y}
                    radius={8 / scale}
                    stroke="#f59e0b"
                    strokeWidth={2 / scale}
                  />
                  <Rect
                    x={snapIndicator.x - 4 / scale}
                    y={snapIndicator.y - 4 / scale}
                    width={8 / scale}
                    height={8 / scale}
                    stroke="#f59e0b"
                    strokeWidth={1.5 / scale}
                    rotation={snapIndicator.type === 'intersection' ? 45 : 0}
                  />
                </Group>
              )}

              {/* AI proposal overlay (TASKS 9/14) — the "display overlay" step of Detect →
                  Suggest → Overlay → Edit → Approve. These are NOT measurements: they are drawn
                  dashed, on top, colour-coded by confidence (green / yellow / red), and they
                  vanish the moment they are approved (becoming real measurements) or rejected.
                  Geometry is normalized 0..1, so it maps onto the raster at any zoom. */}
              {aiOpen &&
                image &&
                assist.proposals.map((proposal) => {
                  const points = (proposal.points || []).flatMap((pt) => [
                    pt.x * image.width,
                    pt.y * image.height,
                  ]);
                  // A Length detection is an OPEN path: two points is a valid run.
                  const closed = proposal.closed !== false;
                  if (points.length < (closed ? 6 : 4)) return null;
                  const selected = proposal.id === selectedProposalId;
                  // TASK 4 — "avoid overlapping highlights". With every proposal drawn at equal
                  // weight, a dense sheet is a wall of dashed shapes and the selected one is
                  // invisible inside it. So selection SUPPRESSES the others: the chosen shape is
                  // drawn solid, filled and thick, and the rest fade to a faint outline. There is
                  // never more than one highlighted geometry on the canvas.
                  const dimmed = selectedProposalId && !selected;
                  const bandColor = proposal.bandColor || '#dc2626';
                  const fill = selected ? `${bandColor}55` : dimmed ? 'transparent' : `${bandColor}22`;

                  return (
                    <Group key={proposal.id} opacity={dimmed ? 0.35 : 1}>
                      <Line
                        points={points}
                        closed={closed}
                        fill={closed ? fill : undefined}
                        stroke={bandColor}
                        strokeWidth={(selected ? 4 : dimmed ? 1 : 2) / scale}
                        // The selected proposal is drawn SOLID. A dashed outline reads as
                        // "provisional", which every proposal is — but the one being judged
                        // should be unmistakable. (An empty array, not undefined: Konva keeps
                        // the previous dash pattern when the prop goes away.)
                        dash={selected ? [] : [8 / scale, 4 / scale]}
                        lineCap="round"
                        lineJoin="round"
                        onClick={() => focusProposal(proposal.id)}
                        onTap={() => focusProposal(proposal.id)}
                      />
                      {/* The label follows the highlight: hidden on the dimmed shapes, so the
                          selected one's name is the only text competing for attention. */}
                      {!dimmed && (
                        <Text
                          x={Math.min(...proposal.points.map((p) => p.x)) * image.width + 6 / scale}
                          y={Math.min(...proposal.points.map((p) => p.y)) * image.height + 6 / scale}
                          text={`${proposal.label} · ${Math.round(proposal.confidence * 100)}%`}
                          fontSize={(selected ? 15 : 13) / scale}
                          fill={bandColor}
                          fontStyle="bold"
                          listening={false}
                        />
                      )}
                    </Group>
                  );
                })}
            </Layer>
          </Stage>
        </div>
      </div>

      {/* Side Panel.
          `shrink-0` is the important one: without it the column is a flex item that will happily
          be squeezed below 320px by the canvas beside it, which is what crushes the controls on a
          1366-wide laptop. `divide-y` owns the separators so the panels themselves don't each
          bring their own (they disagreed — some had a top border, some a bottom, some neither,
          which produced doubled and missing rules down the column). `min-h-0` lets it actually
          scroll inside the flex row instead of pushing the page. */}
      <ResponsiveSidePanel as="aside" className="flex min-h-0 shrink-0 flex-col divide-y divide-border overflow-y-auto border-l border-border bg-card lg:w-80 2xl:w-96" label="Tools & details">
        <MeasurementModeSelector
          mode={measurementMode}
          onChange={changeMeasurementMode}
          areaUnit={areaUnit}
          onAreaUnitChange={setAreaUnit}
        />
        <CalibrationPanel
          calibrationData={calibrationData}
          onCalibrate={() => setMeasurementTool('calibration')}
        />

        {/* Measurement Inspector (TASK 1) — extracted into its own component on the FloatingPanel
            primitive: opaque, portalled above every other layer, draggable, resizable,
            minimizable, maximizable, dockable and Esc-to-close. It used to be ~470 lines of JSX
            inlined here, rendered inside the scrolling sidebar with a background class that
            compiled to nothing — which is exactly why it was see-through. */}
        <Inspector
          measurement={selectedMeasurement}
          onClose={() => setSelectedMeasurementId(null)}
          onUpdateFields={updateMeasurementFields}
          onUpdateProperty={updateMeasurementProperty}
          onDelete={(id) => {
            if (confirm('Delete this measurement?')) deleteMeasurement(id);
          }}
          elementTypes={elementTypes}
          subtypesFor={subtypesFor}
          measurementMode={measurementMode}
          volumeHeight={volumeHeight}
          areaUnit={areaUnit}
          inheritedModifier={inheritedModifier}
          viewMode={viewMode}
          activeRoom={activeRoom}
          creatingAsset={creatingAsset}
          onCreateAsset={createAssetFromMeasurement}
          onOpenWallView={openWallView}
          onToggleWallVisibility={toggleWallVisibility}
          onAddPointAfter={addPointAfter}
          onDeletePoint={deletePoint}
          onHoverWall={setHoveredWallIndex}
          onHoverPoint={setHoveredPointIndex}
        />

        {/* AI Assist — the review workflow (analyse → propose → review → approve → measure). */}
        <AiAssistPanel
          open={aiOpen}
          onClose={() => setAiOpen(false)}
          assist={assist}
          selectedProposalId={selectedProposalId}
          // TASKS 4/8 — selecting a proposal in the panel highlights it, zooms to it and
          // centres the canvas on it, so the user always knows what they are approving.
          onSelectProposal={focusProposal}
          canAnalyze={canAnalyze}
          analyzeBlockedReason={analyzeBlockedReason}
        />


        {/* Dynamic sidebar (Task 4/13): Tile mode keeps the full tile panel; every other mode
            shows a generic measurement summary. */}
        {isTileMode ? (
          <TileSettingsPanel roomId={activeRoomId} />
        ) : (
          <MeasurementSummary
            mode={measurementMode}
            calibrated={Boolean(calibrationData)}
            stats={summaryStats}
            volumeHeight={volumeHeight}
            onVolumeHeightChange={setVolumeHeight}
            paintSettings={paintSettings}
            onPaintChange={setPaintSettings}
            roofingSettings={roofingSettings}
            onRoofingChange={setRoofingSettings}
            modifier={modifiers?.[measurementMode]}
            onModifierChange={(patch) => setModifier(measurementMode, patch)}
            projectName={projectName}
            areaUnit={areaUnit}
          />
        )}

        {/* Categorised, named measurement list (Priorities 2/3/4). Hidden in Tile mode, which
            keeps its own tile panel. Reflects the ACTIVE view's boundaries; click to select. */}
        {!isTileMode && (
          <MeasurementList
            measurements={measurements}
            calibrationData={calibrationData}
            roomName={activeRoom?.name || ''}
            mode={measurementMode}
            volumeHeight={volumeHeight}
            areaUnit={areaUnit}
            selectedId={selectedMeasurementId}
            onSelect={(id) => setSelectedMeasurementId(id)}
          />
        )}
      </ResponsiveSidePanel>

      {/* Calibration entry dialog (opens after the 2-point line is drawn) */}
      <CalibrationDialog
        open={Boolean(pendingCalibration)}
        pixelDistance={pendingCalibration?.pixelDistance}
        defaultUnit={calibrationData?.unit}
        onConfirm={applyCalibration}
        onCancel={cancelCalibration}
      />

      {/* Right-click context menu for the selected polygon (Sprint 1) */}
      {contextMenu && (() => {
        const target = measurements.find((m) => m.id === contextMenu.measurementId);
        if (!target) return null;
        const close = () => setContextMenu(null);
        const Item = ({ onClick, children, danger }) => (
          <button
            onClick={() => {
              onClick();
              close();
            }}
            className={`block w-full px-3 py-1.5 text-left text-sm hover:bg-accent ${
              danger ? 'text-destructive' : 'text-foreground'
            }`}
          >
            {children}
          </button>
        );
        return (
          <>
            <div className="fixed inset-0 z-[89]" onClick={close} onContextMenu={(e) => { e.preventDefault(); close(); }} />
            <div
              className="fixed z-[90] w-48 overflow-hidden rounded-md border border-border bg-card py-1 shadow-lg"
              style={{ left: contextMenu.screenX, top: contextMenu.screenY }}
            >
              <Item onClick={() => { setSelectedMeasurementId(target.id); setMeasurementTool('select'); }}>Edit vertices</Item>
              <Item onClick={() => { const name = prompt('Rename measurement', target.name || target.roomName || ''); if (name != null) updateMeasurementLabel(target.id, name); }}>Rename…</Item>
              {/* A path can be picked back up from either loose end, or joined to a neighbouring
                  run — "stop anywhere, continue later, extend later, merge later" without ever
                  redrawing what is already measured. */}
              {isLine(target) && (
                <>
                  <div className="my-1 border-t border-border" />
                  <Item onClick={() => startExtendingPath(target.id, false)}>Continue from end</Item>
                  <Item onClick={() => startExtendingPath(target.id, true)}>Continue from start</Item>
                  <Item
                    onClick={() => {
                      if (!mergePathWithNearest(target.id)) {
                        toast.info(
                          'No other path ends near this one. Drag an endpoint onto another path’s endpoint, then merge.'
                        );
                      }
                    }}
                  >
                    Merge with adjoining path
                  </Item>
                  <div className="my-1 border-t border-border" />
                </>
              )}
              {!isLine(target) && !target.isTileMarker && !target.isProduct && !target.isPaint && (
                <Item
                  onClick={() => {
                    const makeExclusion = !target.isExclusion;
                    updateMeasurementProperty(target.id, 'isExclusion', makeExclusion);
                    updateMeasurementProperty(target.id, 'isRoomBoundary', !makeExclusion);
                  }}
                >
                  {target.isExclusion ? 'Convert to boundary' : 'Mark as exclusion'}
                </Item>
              )}
              <Item onClick={() => duplicateMeasurement(target.id)}>Duplicate</Item>
              <div className="my-1 border-t border-border" />
              <Item danger onClick={() => deleteMeasurement(target.id)}>Delete</Item>
            </div>
          </>
        );
      })()}
    </div>
  );
};

const ToolButton = ({ active, onClick, icon, tooltip, disabled }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className={`p-2 rounded transition-colors ${
      active ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'
    } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
    title={tooltip}
  >
    {icon}
  </button>
);

export default MeasurementCanvas;

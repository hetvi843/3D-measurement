// ASC 3D Takeoff — AI Assist state (analysis → review → measurements).
//
// Holds everything the AI review workflow needs on the client, so the canvas component stays a
// canvas component and the panel stays a panel. It owns:
//
//   • running an analysis for the current page (assembling the payload from what the canvas
//     already has: the raster, the marked regions, and the page's persisted vector data)
//   • the proposal queue, and the edits/approvals/rejections made against it
//   • turning APPROVED proposals into real measurements — by handing them to the caller's
//     existing measurement engine, never by writing measurements itself
//
// The last point is TASK 13, and it is the reason `onCreateMeasurements` is a callback rather
// than something this hook does. Approved geometry flows into the SAME code path that a
// hand-drawn polygon flows into (postProcessDetectedPolygons → the store → the takeoff autosave),
// so there is exactly one measurement engine and AI-created spaces are indistinguishable from
// hand-drawn ones the moment they exist — editable, deletable, exportable, and identical.

import { useCallback, useEffect, useRef, useState } from 'react';
import { aiApi, fetchPageVectors } from '../services/aiService';
import useStore from '../store/useStore';

const IDLE = { running: false, stage: null };

export function useAiAssist({ projectId, drawingId, page, image, onCreateMeasurements }) {
  const blueprintBoundary = useStore((s) => s.blueprintBoundary);
  // TASK 2 — what the user is measuring. Sent with every analysis so ONE pipeline detects the
  // right thing: enclosed polygons for Area, perimeter paths for Length, roof planes for
  // Roofing, and so on. Read from the store rather than passed in, because it is the same value
  // the toolbar and the sidebar already act on — there is no second source of truth for it.
  const measurementMode = useStore((s) => s.measurementMode);

  const [status, setStatus] = useState(null); // provider/OCR capability report
  const [knowledge, setKnowledge] = useState(null);
  const [ontology, setOntology] = useState({ categories: [], types: [], subtypes: [] });

  const [run, setRun] = useState(null);
  const [proposals, setProposals] = useState([]);
  const [legend, setLegend] = useState([]); // detected legend SUGGESTIONS, pending approval
  const [progress, setProgress] = useState(IDLE);
  const [error, setError] = useState(null);
  const [learning, setLearning] = useState(null); // { learned, similar, message }

  // Keeps a stale response from a previous page/drawing out of the current one's queue.
  const requestRef = useRef(0);

  // --- context (ontology + knowledge + capability) --------------------------
  const loadContext = useCallback(async () => {
    if (!projectId) return;
    try {
      const data = await aiApi.context(projectId);
      setStatus(data.status);
      setKnowledge(data.knowledge);
      setOntology(data.ontology);
    } catch (err) {
      setError(readError(err));
    }
  }, [projectId]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  // Restore the review queue when the drawing changes — proposals from a previous session are
  // still pending, and dropping them would silently lose work the user meant to come back to.
  useEffect(() => {
    if (!projectId || !drawingId) return;
    let cancelled = false;
    aiApi
      .listProposals(projectId, { drawingId, status: 'PENDING' })
      .then((pending) => {
        if (!cancelled) setProposals(pending);
      })
      .catch(() => {
        /* a failed restore just means an empty queue — the user can re-run */
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, drawingId]);

  // --- analysis ------------------------------------------------------------
  //
  // One code path serves both "analyse this page" (reference = null) and reference-based
  // detection ("find the rooms like this one"). The only difference is the `reference` the server
  // is given; everything else — the page's own text and wall lines, the marked regions, the review
  // queue that comes back — is identical, which is the point: reference detection reuses the whole
  // existing workflow.
  const runAnalysis = useCallback(async (reference = null) => {
    if (!projectId || !page || !image) return;

    const requestId = ++requestRef.current;
    setError(null);
    setLearning(null);
    setProgress({ running: true, stage: reference ? 'Finding similar rooms…' : 'Reading the page…' });

    try {
      // 1. The page's OWN data: exact text and real wall lines, extracted from the PDF at upload
      //    and persisted with the page. This is what makes boundary detection real rather than
      //    estimated — and it costs nothing.
      const vectors = await fetchPageVectors(page.vectorsKey);

      setProgress({ running: true, stage: 'Preparing the drawing…' });

      // 2. The raster the model looks at. Same-origin (served by /api/files), so the canvas is
      //    not tainted and can be exported.
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').drawImage(image, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');

      // 3. The marked regions. The store keeps them in IMAGE PIXELS; every coordinate the AI
      //    subsystem exchanges is normalized to 0..1 of the page, so convert once, here.
      const normalizeRect = (rect) =>
        rect
          ? {
              x: rect.x / image.width,
              y: rect.y / image.height,
              width: rect.width / image.width,
              height: rect.height / image.height,
            }
          : null;

      setProgress({ running: true, stage: 'Analysing…' });

      const result = await aiApi.analyze({
        projectId,
        drawingId: drawingId || null,
        pageClientId: page.id,
        pageNumber: page.pageNum ?? 1,
        image: dataUrl,
        pageSize: { width: image.width, height: image.height },
        textBlocks: vectors.textBlocks,
        segments: vectors.segments,
        blueprintRegion: normalizeRect(blueprintBoundary),
        // TASK 2 — tune the one pipeline to the measurement type in play.
        measurementMode,
        // No legendRegion is sent: the legend is detected automatically on the server (its heading,
        // with revision-table / title-block exclusion). Legend is metadata, never a drawn object.
        // Present only when the user asked to detect rooms like one they selected. Its polygon is
        // already page-normalized (proposals and seeds are), so it goes as-is.
        reference: reference
          ? { points: reference.points, label: reference.label || '' }
          : undefined,
      });

      if (requestId !== requestRef.current) return; // a newer analysis overtook this one

      setRun(result.run);
      setProposals(result.proposals);
      setLegend(result.legend || []);
      setProgress(IDLE);
    } catch (err) {
      if (requestId !== requestRef.current) return;
      setError(readError(err));
      setProgress(IDLE);
    }
  }, [projectId, drawingId, page, image, blueprintBoundary, measurementMode]);

  const analyze = useCallback(() => runAnalysis(null), [runAnalysis]);

  /** Detect the rooms similar to one the user selected (its page-normalized polygon + label). */
  const detectSimilar = useCallback(
    (room) => {
      if (!room?.points || room.points.length < 3) return;
      return runAnalysis({ points: room.points, label: room.label });
    },
    [runAnalysis]
  );

  // --- review (TASKS 9, 14, 15) --------------------------------------------

  const updateProposal = useCallback(async (proposalId, changes) => {
    try {
      const updated = await aiApi.updateProposal(proposalId, changes);
      setProposals((list) => list.map((p) => (p.id === proposalId ? updated : p)));
      return updated;
    } catch (err) {
      setError(readError(err));
      return null;
    }
  }, []);

  /**
   * Approve proposals → measurements.
   *
   * The server marks them approved and hands back `measurementSeeds`: geometry (normalized) plus
   * the classification it resolved. The caller converts those into measurements through the
   * EXISTING measurement engine and returns the client ids it created, which we then record
   * against the proposals — closing the Blueprint → Measurement provenance chain.
   */
  const approve = useCallback(
    async (proposalIds, { force = false } = {}) => {
      if (!proposalIds?.length) return null;
      setError(null);
      try {
        const { measurementSeeds } = await aiApi.review(projectId, proposalIds, 'approve', force);

        const links = (await onCreateMeasurements?.(measurementSeeds)) || [];
        if (links.length > 0) {
          await aiApi.attachMeasurements(projectId, links);
        }

        // Approved proposals leave the review queue — they are measurements now.
        setProposals((list) => list.filter((p) => !proposalIds.includes(p.id)));
        return { created: links.length };
      } catch (err) {
        setError(readError(err));
        return null;
      }
    },
    [projectId, onCreateMeasurements]
  );

  const reject = useCallback(
    async (proposalIds) => {
      if (!proposalIds?.length) return;
      try {
        await aiApi.review(projectId, proposalIds, 'reject');
        setProposals((list) => list.filter((p) => !proposalIds.includes(p.id)));
      } catch (err) {
        setError(readError(err));
      }
    },
    [projectId]
  );

  // --- learning (TASK 11) ---------------------------------------------------

  /**
   * The user reclassified a proposal. Apply it, then ask the server what ELSE it now knows: a
   * correction to one "B" teaches the project that B = Balcony, and every other B on the page
   * becomes a suggestion the user can accept in one click.
   */
  const correctAndLearn = useCallback(
    async (proposal, buildingElementTypeId, buildingElementSubtypeId = null) => {
      const updated = await updateProposal(proposal.id, {
        buildingElementTypeId,
        buildingElementSubtypeId,
      });
      if (!updated) return;

      try {
        const result = await aiApi.learn(projectId, {
          proposalId: proposal.id,
          label: proposal.rawLabel || proposal.label,
          buildingElementTypeId,
          buildingElementSubtypeId,
        });
        // Only surface it when there is actually something to offer.
        setLearning(result.learned && result.similar.length > 0 ? result : null);
        if (result.learned) loadContext(); // knowledge changed — refresh the legend view
      } catch (err) {
        setError(readError(err));
      }
    },
    [projectId, updateProposal, loadContext]
  );

  /** Accept the learned suggestion for the similar spaces. */
  const applyLearned = useCallback(async () => {
    if (!learning?.similar?.length) return;
    const ids = learning.similar.map((s) => s.proposalId);
    const typeId = learning.similar[0].to.buildingElementTypeId;
    try {
      const updated = await aiApi.applySimilar(projectId, ids, typeId);
      const byId = new Map(updated.map((p) => [p.id, p]));
      setProposals((list) => list.map((p) => byId.get(p.id) || p));
      setLearning(null);
    } catch (err) {
      setError(readError(err));
    }
  }, [projectId, learning]);

  const dismissLearned = useCallback(() => setLearning(null), []);

  // --- legend (TASK 6) ------------------------------------------------------

  const saveLegend = useCallback(
    async (entries, approveEntries = true) => {
      const result = await aiApi.mergeLegend(projectId, entries, approveEntries);
      setKnowledge(result.knowledge);
      // Approved entries are no longer pending suggestions.
      setLegend((list) => list.filter((e) => !entries.some((entry) => entry.abbreviation === e.abbreviation)));
      return result;
    },
    [projectId]
  );

  const saveKnowledge = useCallback(
    async (next) => {
      const saved = await aiApi.updateKnowledge(projectId, {
        legend: next.legend,
        rules: next.rules,
        notes: next.notes,
      });
      setKnowledge(saved);
      return saved;
    },
    [projectId]
  );

  return {
    // capability + memory
    status,
    knowledge,
    ontology,
    // analysis
    run,
    proposals,
    legend,
    progress,
    error,
    clearError: () => setError(null),
    analyze,
    detectSimilar,
    // review
    updateProposal,
    approve,
    reject,
    // learning
    learning,
    correctAndLearn,
    applyLearned,
    dismissLearned,
    // knowledge
    saveLegend,
    saveKnowledge,
    reloadContext: loadContext,
  };
}

function readError(err) {
  return (
    err?.response?.data?.error?.message ||
    err?.message ||
    'Something went wrong running the analysis.'
  );
}

export default useAiAssist;

// ASC 3D Takeoff — AI learning (TASK 11).
//
// "When the user corrects one balcony, the AI should recognise similar balconies."
//
// It works by writing the correction into the PROJECT'S KNOWLEDGE — the same file the user can
// open and edit (TASK 5) — and then re-deriving suggestions for every other proposal that
// shares the corrected abbreviation. Two consequences worth being explicit about:
//
//   • The learning is INSPECTABLE. It is not a hidden weight somewhere; it is a legend row that
//     says "B = Balcony", which the user can see, change or delete. If the AI "learns" something
//     wrong, the fix is one edit, not a retrain.
//   • The learning PERSISTS and COMPOUNDS. The next analysis of the next drawing in this project
//     starts with "B = Balcony" already known, so it classifies balconies correctly on the first
//     pass — the correction is not re-taught per page.
//
// And it still never auto-applies: correcting one "B" SUGGESTS the others (TASK 11's "AI
// suggests remaining B rooms. User approves."). The user confirms the sweep.

import { ClassificationService } from '../classification/ClassificationService.js';
import { parseKnowledge } from '../knowledge/knowledgeSchema.js';

export class LearningService {
  /**
   * Apply one user correction.
   *
   * @param {object} input
   * @param {object} input.knowledge     the project's current knowledge
   * @param {object} input.correction    { label, buildingElementTypeId, buildingElementSubtypeId?, meaning? }
   * @param {Array}  input.proposals     the run's other proposals, to find the similar ones
   * @param {object} input.ontology      { categories, types, subtypes }
   * @returns {{ knowledge, learned, similar }}
   *   knowledge — updated document (caller persists it)
   *   learned   — the legend entry that was written, or null if nothing was learnable
   *   similar   — the other proposals this correction now applies to, each with the
   *               classification it WOULD get. Nothing is mutated; the user approves the sweep.
   */
  apply({ knowledge, correction, proposals = [], ontology = {} }) {
    const current = parseKnowledge(knowledge);
    const label = String(correction?.label || '').trim();
    const abbreviation = ClassificationService.abbreviationOf(label);

    const type = (ontology.types || []).find((t) => t.id === correction?.buildingElementTypeId) || null;
    const subtype = correction?.buildingElementSubtypeId
      ? (ontology.subtypes || []).find((s) => s.id === correction.buildingElementSubtypeId)
      : null;

    // Nothing generalisable: a correction on a label with no abbreviation (e.g. the user renamed
    // one space "Bob's Office") teaches nothing about other spaces, and must not.
    if (!abbreviation || !type) {
      return { knowledge: current, learned: null, similar: [] };
    }

    // Write/replace the legend entry. It is `source: 'user'` and `approved: true` because a
    // correction IS the user's decision — this is the one path where an entry needs no further
    // approval, since the approval already happened when they made the correction.
    const entry = {
      abbreviation: abbreviation.toUpperCase(),
      meaning: correction.meaning?.trim() || type.name,
      buildingElementTypeCode: type.code,
      buildingElementSubtypeCode: subtype?.code ?? null,
      confidence: 1,
      source: 'user',
      approved: true,
      notes: `Learned from a correction to "${label}".`,
    };

    const legend = current.legend.filter(
      (e) => e.abbreviation.toUpperCase() !== entry.abbreviation
    );
    legend.push(entry);

    const updated = parseKnowledge({ ...current, legend });

    // Re-classify the run's other proposals with the NEW knowledge, and report the ones the
    // correction changes. This is the "AI suggests the remaining B rooms" step.
    const classifier = new ClassificationService(ontology);
    const similar = [];

    for (const proposal of proposals) {
      if (!proposal || proposal.id === correction.proposalId) continue;
      // Only proposals built on the same abbreviation are "similar" — that is what the user
      // actually taught. A proposal labelled "BALCONY" in full is already handled by the
      // ontology; one labelled "B2" is the case this exists for.
      const proposalAbbreviation = ClassificationService.abbreviationOf(proposal.label);
      if (!proposalAbbreviation || proposalAbbreviation !== entry.abbreviation) continue;
      // Already correct, or already reviewed by the user — leave it alone.
      if (proposal.buildingElementTypeId === type.id) continue;
      if (proposal.status && proposal.status !== 'PENDING') continue;

      const classification = classifier.classify(proposal.label, updated);
      similar.push({
        proposalId: proposal.id,
        label: proposal.label,
        from: {
          buildingElementTypeId: proposal.buildingElementTypeId ?? null,
          buildingElementName: proposal.buildingElementName ?? null,
        },
        to: classification,
        reason: `"${proposal.label}" uses the same "${entry.abbreviation}" code you just corrected.`,
      });
    }

    return { knowledge: updated, learned: entry, similar };
  }
}

export const learningService = new LearningService();
export default learningService;

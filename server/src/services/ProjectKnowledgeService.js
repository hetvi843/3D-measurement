// ASC 3D Takeoff — ProjectKnowledgeService (TASK 5).
//
// Owns the project's memory: read it, edit it, render it as Markdown, accept an edited
// Markdown back, and merge AI-detected legend entries into it once the user approves them
// (TASK 6).
//
// The important behaviour is the MERGE, not the CRUD. Knowledge accumulates from three
// directions — the AI proposes entries, the user edits them, and corrections teach new ones
// (TASK 11) — and they must not clobber each other:
//
//   • A user-owned entry is never overwritten by an AI suggestion. If the user has said
//     "B = Bedroom" for this project, a model that thinks "B = Balcony" does not get to
//     silently change it. The conflict is reported instead.
//   • An AI suggestion arrives `approved: false`. It is visible in the Legend Editor and it is
//     NOT used by the classifier until a person approves it.
//   • Re-running an analysis refreshes the confidence/location of an unapproved suggestion
//     rather than piling up duplicates of it.

import { aiRepository } from '../repositories/AiRepository.js';
import { NotFoundError, BadRequestError } from '../lib/AppError.js';
import {
  parseKnowledge,
  defaultKnowledge,
  knowledgeSchema,
} from '../ai/knowledge/knowledgeSchema.js';
import {
  renderKnowledgeMarkdown,
  parseKnowledgeMarkdown,
} from '../ai/knowledge/knowledgeMarkdown.js';

export class ProjectKnowledgeService {
  constructor(repo = aiRepository) {
    this.repo = repo;
  }

  async #assertProject(context, projectId) {
    const project = await this.repo.findProject(context, projectId);
    if (!project) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');
    return project;
  }

  /**
   * The project's knowledge. A project that has never had one gets the DEFAULTS — the standard
   * drawing conventions, seeded as ordinary editable rules — without a write, so simply opening
   * a project does not create rows.
   */
  async get(context, projectId) {
    const project = await this.#assertProject(context, projectId);
    const row = await this.repo.getKnowledge(context, projectId);

    return {
      projectId,
      projectName: project.name,
      version: row?.version ?? 0,
      updatedAt: row?.updatedAt ?? null,
      persisted: Boolean(row),
      ...parseKnowledge(row?.content ?? defaultKnowledge()),
    };
  }

  /** The same document as Markdown — the human face of it (TASK 5: "Knowledge.md"). */
  async getMarkdown(context, projectId) {
    const knowledge = await this.get(context, projectId);
    return renderKnowledgeMarkdown(knowledge, { projectName: knowledge.projectName });
  }

  /** Replace the document from a structured edit (the Legend Editor / Knowledge panel). */
  async update(context, projectId, body) {
    await this.#assertProject(context, projectId);

    const parsed = knowledgeSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message || 'Invalid knowledge document', {
        code: 'VALIDATION_ERROR',
        details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    const content = parseKnowledge(parsed.data);
    // Room templates are machine-managed memory the Legend Editor never sends. A structured save
    // that omits them must not wipe them — preserve what is stored.
    if (body?.templates === undefined) {
      const existing = await this.repo.getKnowledge(context, projectId);
      content.templates = parseKnowledge(existing?.content ?? defaultKnowledge()).templates;
    }
    const row = await this.repo.saveKnowledge(context, projectId, content, context.userId);
    return { projectId, version: row.version, updatedAt: row.updatedAt, ...content };
  }

  /**
   * Replace the document from an edited Markdown file.
   *
   * Merged ONTO the stored document rather than replacing it: Markdown carries what a human
   * can see (the abbreviation, its meaning, the element it maps to, whether it's approved), and
   * the stored JSON carries provenance the user never sees or types (where on the sheet the row
   * was found, which run detected it, how sure it was). A Markdown edit changes the former and
   * must not silently destroy the latter.
   */
  async updateFromMarkdown(context, projectId, markdown) {
    await this.#assertProject(context, projectId);
    if (typeof markdown !== 'string' || markdown.trim() === '') {
      throw new BadRequestError('Markdown content is required', { code: 'KNOWLEDGE_EMPTY' });
    }

    const existing = await this.repo.getKnowledge(context, projectId);
    const current = parseKnowledge(existing?.content ?? defaultKnowledge());
    const edited = parseKnowledgeMarkdown(markdown);

    const byAbbreviation = new Map(current.legend.map((entry) => [entry.abbreviation, entry]));
    const legend = edited.legend.map((entry) => {
      const previous = byAbbreviation.get(entry.abbreviation);
      // Keep the provenance; take the meaning, mapping and approval from what the human wrote.
      return previous ? { ...previous, ...entry } : entry;
    });

    // Markdown carries the human-visible legend/rules/notes; the stored templates are machine
    // memory that has no Markdown representation, so carry them across the edit.
    const content = parseKnowledge({ ...edited, legend, templates: current.templates });
    const row = await this.repo.saveKnowledge(context, projectId, content, context.userId);
    return { projectId, version: row.version, updatedAt: row.updatedAt, ...content };
  }

  /**
   * Merge AI-detected legend entries in (TASK 6: "AI suggestions appear. User approves.").
   *
   * @param {Array} entries   detected entries from an analysis run
   * @param {boolean} approve TRUE only when the user explicitly approved them in the editor
   * @returns {{ knowledge, added, updated, conflicts }}
   */
  async mergeDetectedLegend(context, projectId, entries, { approve = false } = {}) {
    await this.#assertProject(context, projectId);

    const existing = await this.repo.getKnowledge(context, projectId);
    const current = parseKnowledge(existing?.content ?? defaultKnowledge());
    const byAbbreviation = new Map(current.legend.map((entry) => [entry.abbreviation, entry]));

    const added = [];
    const updated = [];
    const conflicts = [];

    for (const raw of entries || []) {
      const abbreviation = String(raw.abbreviation || '').trim().toUpperCase();
      if (!abbreviation) continue;

      const candidate = {
        abbreviation,
        meaning: String(raw.meaning || '').trim(),
        buildingElementTypeCode: raw.buildingElementTypeCode ?? null,
        buildingElementSubtypeCode: raw.buildingElementSubtypeCode ?? null,
        confidence: Number(raw.confidence) || 0,
        source: 'ai',
        approved: Boolean(approve),
        location: raw.location ?? null,
        pageNumber: raw.pageNumber ?? null,
      };
      if (!candidate.meaning) continue;

      const previous = byAbbreviation.get(abbreviation);

      if (!previous) {
        byAbbreviation.set(abbreviation, candidate);
        added.push(candidate);
        continue;
      }

      // The user owns this abbreviation and the AI disagrees → surface it, change nothing.
      // A wrong legend entry propagates into every classification and every measurement built
      // on it, so this is the one place the AI must not win by default.
      const disagrees = previous.meaning.toLowerCase() !== candidate.meaning.toLowerCase();
      if (previous.source === 'user' && previous.approved && disagrees) {
        conflicts.push({
          abbreviation,
          yours: previous.meaning,
          detected: candidate.meaning,
          confidence: candidate.confidence,
        });
        continue;
      }

      // Otherwise refresh the (still unapproved, or AI-sourced) entry in place.
      byAbbreviation.set(abbreviation, {
        ...previous,
        ...candidate,
        approved: approve || previous.approved,
      });
      updated.push(candidate);
    }

    const content = parseKnowledge({ ...current, legend: [...byAbbreviation.values()] });
    const row = await this.repo.saveKnowledge(context, projectId, content, context.userId);

    return {
      knowledge: { projectId, version: row.version, updatedAt: row.updatedAt, ...content },
      added,
      updated,
      conflicts,
    };
  }
}

export const projectKnowledgeService = new ProjectKnowledgeService();
export default projectKnowledgeService;

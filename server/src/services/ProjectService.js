// ASC 3D Takeoff — ProjectService.
//
// Business logic for the Project module — Project is the parent object of the workflow.
// Controllers stay thin: they pass the TenantContext + validated DTO here and get back
// API-ready objects. This layer owns the rules that are NOT expressible in a Zod schema:
//   • project `name` is unique per tenant (friendly 409 instead of a raw DB error)
//   • not-found vs. cross-tenant are both surfaced as 404 (no existence disclosure)
//
// It is framework-agnostic (no req/res) and delegates all persistence to ProjectRepository.

import { projectRepository } from '../repositories/ProjectRepository.js';
import { buildingRepository } from '../repositories/BuildingRepository.js';
import { NotFoundError, ConflictError } from '../lib/AppError.js';
import { TenantContext } from '../tenancy/TenantContext.js';

export class ProjectService {
  constructor(repo = projectRepository, buildings = buildingRepository) {
    this.repo = repo;
    this.buildings = buildings;
  }

  /**
   * Paginated list of the tenant's projects.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} query validated list-query DTO
   */
  async list(context, query = {}) {
    const { items, total, page, pageSize } = await this.repo.list(context, query);
    return {
      data: items.map(toApiProject),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /**
   * Fetch one project or 404.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async getById(context, id) {
    const project = await this.repo.getById(context, id);
    if (!project) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');
    return toApiProject(project);
  }

  /**
   * Resolve the company that OWNS a project so a SUPER_ADMIN can open it regardless of the
   * company they currently have selected (P1 — cross-company open). A super admin operates
   * within one selected tenant at a time (X-Company-Id), so opening a project in a different
   * company would otherwise 404. This looks the project up GLOBALLY for a super admin (an
   * unscoped context reads across tenants) and returns its `companyId`; the client then adopts
   * that company and loads the takeoff. Regular users are still strictly scoped to their own
   * company — for them this is just a scoped lookup (and can only ever return their own id).
   *
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @returns {Promise<{ id: string, name: string, companyId: string }>}
   */
  async resolveTenant(context, id) {
    const lookupContext = context.isSuperAdmin
      ? new TenantContext({
          companyId: null, // unscoped → reads across every tenant
          userId: context.userId,
          role: context.role,
          isSuperAdmin: true,
        })
      : context;
    const project = await this.repo.getById(lookupContext, id);
    if (!project) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');
    return { id: project.id, name: project.name, companyId: project.companyId };
  }

  /**
   * Chronological activity timeline for one project. 404 if the project does not exist in
   * the tenant. There is no audit-log table — the timeline is derived from the timestamps
   * of the live entities (the project itself + its drawings, rooms, measurements, and the
   * assessments / reserve-fund plans / reports of its buildings). Newest first, capped.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async getActivity(context, id) {
    const project = await this.getById(context, id); // throws NotFoundError if absent
    const sources = await this.repo.getActivity(context, id);
    return buildActivityEvents(project, sources);
  }

  /**
   * Create a project.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} dto validated create DTO
   */
  async create(context, dto) {
    if (dto.name && (await this.repo.nameExists(context, dto.name))) {
      throw new ConflictError('A project with this name already exists', {
        code: 'PROJECT_NAME_TAKEN',
      });
    }

    try {
      const created = await this.repo.create(context, dto);
      // Every project must have at least one building (Company → Project → Building → …). Create
      // a default "Main Building" so the hierarchy holds from creation. Best-effort: a failure
      // here must not fail project creation — the migration/backfill also guarantees a building.
      try {
        await this.buildings.create(context, {
          projectId: created.id,
          name: 'Main Building',
          status: 'ACTIVE',
        });
      } catch {
        /* non-fatal — project still created; a building can be added explicitly */
      }
      return toApiProject(created);
    } catch (err) {
      throw mapPrismaError(err);
    }
  }

  /**
   * Update a project (partial). 404 if it does not exist in the tenant.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} dto validated update DTO
   */
  async update(context, id, dto) {
    // Confirm it exists in-tenant first → clean 404 rather than a silent no-op.
    await this.getById(context, id);

    if (dto.name && (await this.repo.nameExists(context, dto.name, id))) {
      throw new ConflictError('A project with this name already exists', {
        code: 'PROJECT_NAME_TAKEN',
      });
    }

    try {
      const updated = await this.repo.update(context, id, dto);
      if (!updated) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');
      return toApiProject(updated);
    } catch (err) {
      throw mapPrismaError(err);
    }
  }

  /**
   * Soft-delete a project. 404 if it does not exist in the tenant.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  async remove(context, id) {
    const count = await this.repo.softDelete(context, id);
    if (count === 0) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');
  }

  /**
   * Restore an archived project (clear deletedAt). 404 if there is no archived project with this
   * id in the tenant. Archive, never delete — nothing was physically removed, so this brings the
   * project (and everything under it) back exactly as it was.
   */
  async restore(context, id) {
    const count = await this.repo.restore(context, id);
    if (count === 0) throw new NotFoundError('Archived project not found', 'PROJECT_NOT_FOUND');
    return this.getById(context, id);
  }
}

/**
 * Shape a Prisma Project row for the API: drop tenant bookkeeping the client does not
 * need. Dates are left as Date (Express serializes them to ISO strings).
 */
export function toApiProject(p) {
  if (!p) return p;
  return {
    id: p.id,
    name: p.name,
    description: p.description ?? null,
    status: p.status,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

// A drawing's `updatedAt` is bumped by the page-append loop that runs immediately after
// upload, so an update within this window of creation is really still "uploading" and does
// NOT earn its own "Drawing updated" event (avoids a duplicate-looking entry per upload).
const DRAWING_UPDATE_WINDOW_MS = 2 * 60 * 1000;

// Most events the timeline surfaces (after merge + sort). Keeps the response lean and the
// feed skimmable regardless of how busy a project is.
const MAX_ACTIVITY_EVENTS = 50;

/**
 * Turn a project + its related rows (from ProjectRepository.getActivity) into a flat,
 * newest-first list of timeline events. Pure/serializable so the controller can send it
 * as-is and it can be unit-tested without a database.
 *
 * Each event: { id, type, title, description, timestamp } where `type` drives the client
 * icon and `timestamp` is an ISO-ready Date. Rows without a usable timestamp are skipped.
 */
export function buildActivityEvents(project, sources = {}) {
  const {
    drawings = [],
    deletedDrawings = [],
    rooms = [],
    measurements = [],
    assessments = [],
    reservePlans = [],
    reports = [],
  } = sources;

  const events = [];
  const push = (type, title, description, timestamp, id) => {
    if (!timestamp) return;
    const when = new Date(timestamp);
    if (Number.isNaN(when.getTime())) return;
    events.push({ id, type, title, description, timestamp: when });
  };

  if (project) {
    push('project_created', 'Project created', project.name, project.createdAt, `project-${project.id}`);
  }

  for (const d of drawings) {
    const pages = `${d.pageCount} ${d.pageCount === 1 ? 'page' : 'pages'}`;
    push('drawing_uploaded', 'Drawing uploaded', `${d.name} · ${pages}`, d.createdAt, `drawing-up-${d.id}`);

    const created = new Date(d.createdAt).getTime();
    const updated = new Date(d.updatedAt).getTime();
    if (Number.isFinite(created) && Number.isFinite(updated) && updated - created > DRAWING_UPDATE_WINDOW_MS) {
      push('drawing_updated', 'Drawing updated', d.name, d.updatedAt, `drawing-ed-${d.id}`);
    }
  }

  for (const d of deletedDrawings) {
    push('drawing_deleted', 'Drawing deleted', d.name, d.deletedAt, `drawing-del-${d.id}`);
  }

  for (const r of rooms) {
    push('room_created', 'Room created', r.name, r.createdAt, `room-${r.id}`);
  }

  for (const m of measurements) {
    const where = m.room?.name ? `in ${m.room.name}` : m.scope ? `${m.scope} measurement` : 'Measurement';
    push('measurement_added', 'Measurement added', where, m.createdAt, `measurement-${m.id}`);
  }

  for (const a of assessments) {
    const label = a.assessmentYear ? `${a.title} · ${a.assessmentYear}` : a.title;
    push('assessment_created', 'Assessment created', label, a.createdAt, `assessment-${a.id}`);
  }

  for (const p of reservePlans) {
    const isNew = new Date(p.createdAt).getTime() === new Date(p.updatedAt).getTime();
    push(
      'reserve_fund_updated',
      isNew ? 'Reserve Fund created' : 'Reserve Fund updated',
      p.name,
      p.updatedAt,
      `reserve-${p.id}`
    );
  }

  for (const r of reports) {
    push('report_generated', 'Report generated', r.title, r.generatedAt ?? r.createdAt, `report-${r.id}`);
  }

  return events
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
    .slice(0, MAX_ACTIVITY_EVENTS);
}

/**
 * Translate known Prisma errors to AppErrors. P2002 = unique constraint (the
 * companyId+name index) → 409. Anything else bubbles up as-is (→ masked 500).
 */
function mapPrismaError(err) {
  if (err?.code === 'P2002') {
    return new ConflictError('A project with this name already exists', {
      code: 'PROJECT_NAME_TAKEN',
    });
  }
  return err;
}

export const projectService = new ProjectService();
export default projectService;

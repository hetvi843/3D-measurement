// ASC 3D Takeoff — AssessmentRepository.
//
// Data access for the `assessments` table and its sub-resources (`assessment_reports`,
// `measurements`), always tenant-scoped. Every method takes a TenantContext and runs
// through `scopedTransaction`, so each query is enforced TWICE: application-layer companyId
// injection (tenantClient) + database-layer RLS. companyId therefore never appears in the
// query bodies below — it is added automatically, and stamped onto every created row.
//
// Convention (enforced by tenantClient): tenant data uses the FILTER forms
// (findFirst / findMany / updateMany / deleteMany), never the unique-key forms
// (findUnique / update / delete), so the companyId predicate can always be injected.
//
// Nested scoping: an assessment is BUILDING-scoped within its tenant; a report/measurement
// is ASSESSMENT-scoped. Those parent ids are untrusted inputs used purely to narrow
// results — isolation never depends on them, because companyId injection already prevents
// reading another tenant's rows.

import { scopedTransaction } from '../tenancy/withRlsContext.js';
import { CrossTenantAccessError } from '../tenancy/tenant.errors.js';
import { assertSameTenant } from '../middleware/enforceTenantAccess.js';

const ASSESSMENT_INCLUDE = {
  building: { select: { id: true, name: true, code: true } },
  assignedTo: { select: { id: true, firstName: true, lastName: true, email: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true, email: true } },
};

export class AssessmentRepository {
  /**
   * Build the Prisma `where` from list filters. companyId is injected by the scoped
   * client, so it is intentionally absent here.
   */
  #listWhere({
    buildingId,
    assessmentYear,
    yearFrom,
    yearTo,
    status,
    assessmentType,
    inspectorId,
    search,
    includeDeleted,
  } = {}) {
    const yearRange =
      yearFrom != null || yearTo != null
        ? {
            assessmentYear: {
              ...(yearFrom != null ? { gte: yearFrom } : {}),
              ...(yearTo != null ? { lte: yearTo } : {}),
            },
          }
        : {};
    return {
      ...(includeDeleted ? {} : { deletedAt: null }),
      ...(buildingId ? { buildingId } : {}),
      ...(assessmentYear != null ? { assessmentYear } : {}),
      ...yearRange,
      ...(status ? { status } : {}),
      ...(assessmentType ? { assessmentType } : {}),
      ...(inspectorId ? { assignedToId: inspectorId } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { summary: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  /**
   * Paginated, filtered list of the tenant's assessments. Runs the count and the page in
   * one transaction so totals and rows are consistent. Newest assessment year first.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} [opts]
   * @returns {Promise<{ items: object[], total: number, page: number, pageSize: number }>}
   */
  async list(context, opts = {}) {
    const { page = 1, pageSize = 20 } = opts;
    const where = this.#listWhere(opts);

    const { items, total } = await scopedTransaction(context, async (db) => {
      const [items, total] = await Promise.all([
        db.assessment.findMany({
          where,
          include: ASSESSMENT_INCLUDE,
          orderBy: [{ assessmentYear: 'desc' }, { createdAt: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.assessment.count({ where }),
      ]);
      return { items, total };
    });

    return { items, total, page, pageSize };
  }

  /**
   * Every (non-deleted) assessment for one building, oldest year first. Backs the
   * assessment-history and long-term-comparison views.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} buildingId
   * @param {{ yearFrom?: number, yearTo?: number }} [range]
   */
  listForBuilding(context, buildingId, { yearFrom, yearTo } = {}) {
    const where = this.#listWhere({ buildingId, yearFrom, yearTo });
    return scopedTransaction(context, (db) =>
      db.assessment.findMany({
        where,
        include: ASSESSMENT_INCLUDE,
        orderBy: [{ assessmentYear: 'asc' }],
      })
    );
  }

  /**
   * One assessment by id, scoped to the tenant. Returns null if it does not exist OR
   * belongs to another tenant (indistinguishable on purpose).
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   */
  getById(context, id) {
    return scopedTransaction(context, (db) =>
      db.assessment.findFirst({ where: { id, deletedAt: null }, include: ASSESSMENT_INCLUDE })
    );
  }

  /**
   * Create an assessment in the caller's tenant. companyId is stamped from the context by
   * the scoped client, overriding any value in `data`.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {object} data
   */
  create(context, data) {
    return scopedTransaction(context, (db) =>
      db.assessment.create({ data, include: ASSESSMENT_INCLUDE })
    );
  }

  /**
   * Update an assessment, scoped to the tenant. Uses updateMany (so companyId can be
   * injected) then re-reads the row — both in one transaction. Returns the updated
   * assessment, or null if no in-tenant row matched.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @param {object} data
   */
  update(context, id, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.assessment.updateMany({
        where: { id, deletedAt: null },
        data,
      });
      if (count === 0) return null;
      return db.assessment.findFirst({ where: { id }, include: ASSESSMENT_INCLUDE });
    });
  }

  /**
   * Soft-delete an assessment (set deletedAt). Idempotent on already-deleted rows.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} id
   * @returns {Promise<number>} rows affected (0 or 1)
   */
  async softDelete(context, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db.assessment.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date() },
      })
    );
    return count;
  }

  /**
   * Whether the [buildingId, assessmentYear, title] triple is already taken within the
   * tenant (the DB enforces @@unique on it). Optionally exclude one id for updates.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   */
  async tripleExists(context, { buildingId, assessmentYear, title, excludeId } = {}) {
    const found = await scopedTransaction(context, (db) =>
      db.assessment.findFirst({
        where: {
          buildingId,
          assessmentYear,
          title,
          deletedAt: null,
          ...(excludeId ? { NOT: { id: excludeId } } : {}),
        },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  /** Whether a building id exists within the tenant (building scoping for create/update). */
  async buildingExists(context, buildingId) {
    const found = await scopedTransaction(context, (db) =>
      db.building.findFirst({ where: { id: buildingId, deletedAt: null }, select: { id: true } })
    );
    return Boolean(found);
  }

  /** Whether a user (inspector) exists within the tenant and is active. */
  async userExists(context, userId) {
    const found = await scopedTransaction(context, (db) =>
      db.user.findFirst({
        where: { id: userId, deletedAt: null, isActive: true },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  /** Whether a floor exists within the tenant (and optionally belongs to a building). */
  async floorExists(context, floorId, buildingId) {
    const found = await scopedTransaction(context, (db) =>
      db.floor.findFirst({
        where: { id: floorId, deletedAt: null, ...(buildingId ? { buildingId } : {}) },
        select: { id: true },
      })
    );
    return Boolean(found);
  }

  // -- Assessment Reports -----------------------------------------------------

  /**
   * Reports attached to an assessment, newest first. Scoped to the tenant; `assessmentId`
   * only narrows within the tenant.
   * @param {{ reportType?: string, status?: string }} [filters] status is the DB enum form
   */
  listReports(context, assessmentId, { reportType, status } = {}) {
    return scopedTransaction(context, (db) =>
      db.assessmentReport.findMany({
        where: {
          assessmentId,
          deletedAt: null,
          ...(reportType ? { reportType } : {}),
          ...(status ? { status } : {}),
        },
        orderBy: { createdAt: 'desc' },
      })
    );
  }

  /** One report by id within an assessment, scoped to the tenant (null if absent/foreign). */
  getReportById(context, assessmentId, reportId) {
    return scopedTransaction(context, (db) =>
      db.assessmentReport.findFirst({
        where: { id: reportId, assessmentId, deletedAt: null },
      })
    );
  }

  /** Create a report. companyId is stamped from context. */
  createReport(context, data) {
    return scopedTransaction(context, (db) => db.assessmentReport.create({ data }));
  }

  /**
   * Update a report (within its assessment), scoped to the tenant. Returns the updated row
   * or null if no in-tenant row matched.
   */
  updateReport(context, assessmentId, reportId, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db.assessmentReport.updateMany({
        where: { id: reportId, assessmentId, deletedAt: null },
        data,
      });
      if (count === 0) return null;
      return db.assessmentReport.findFirst({ where: { id: reportId } });
    });
  }

  // -- Measurements -----------------------------------------------------------

  /**
   * Measurements recorded under an assessment. Scoped to the tenant; `assessmentId` only
   * narrows within the tenant.
   * @param {{ scope?: string, type?: string, floorId?: string }} [filters]
   */
  listMeasurements(context, assessmentId, { scope, type, floorId } = {}) {
    return scopedTransaction(context, (db) =>
      db.measurement.findMany({
        where: {
          assessmentId,
          deletedAt: null,
          ...(scope ? { scope } : {}),
          ...(type ? { type } : {}),
          ...(floorId ? { floorId } : {}),
        },
        orderBy: { createdAt: 'desc' },
      })
    );
  }

  /** Create a measurement. companyId is stamped from context. */
  createMeasurement(context, data) {
    return scopedTransaction(context, (db) => db.measurement.create({ data }));
  }

  /**
   * All measurements for a set of assessments (within the tenant), used to attach
   * measurement roll-ups to a long-term comparison without an N+1 of per-assessment queries.
   * @param {string[]} assessmentIds
   */
  listMeasurementsForAssessments(context, assessmentIds) {
    if (!assessmentIds || assessmentIds.length === 0) return Promise.resolve([]);
    return scopedTransaction(context, (db) =>
      db.measurement.findMany({
        where: { assessmentId: { in: assessmentIds }, deletedAt: null },
        select: { assessmentId: true, scope: true, type: true, value: true, unit: true },
      })
    );
  }

  /**
   * Fetch by id and assert tenant ownership; throws CrossTenantAccessError if absent or
   * foreign. (Scoping already guarantees this — the assert is the auditable backstop.)
   */
  async getByIdOrThrow(context, id) {
    const assessment = await this.getById(context, id);
    if (!assessment) throw new CrossTenantAccessError();
    assertSameTenant(context, assessment);
    return assessment;
  }
}

export const assessmentRepository = new AssessmentRepository();
export default assessmentRepository;

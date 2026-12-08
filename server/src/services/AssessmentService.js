// ASC 3D Takeoff — AssessmentService.
//
// Business logic for the Assessment Management module. A Building has many assessments
// across years; each records condition, findings, recommendations, measurements and
// produces reports. Controllers stay thin: they pass the TenantContext + validated DTO
// here and get back API-ready objects. This layer owns the rules that are NOT expressible
// in a Zod schema or a DB constraint:
//   • buildingId must reference a building IN THE SAME tenant (building scoping)
//   • inspectorId / floorId must reference in-tenant rows
//   • assessmentYear is derived from assessmentDate when omitted; title defaults to
//     `Assessment {year}`
//   • the [buildingId, assessmentYear, title] triple is unique per tenant (friendly 409)
//   • report status maps API (DRAFT/FINAL/ARCHIVED) ⇄ DB (DRAFT/FINALIZED/ARCHIVED)
//   • measurements roll up into area / volume / dimension summaries (per scope)
//   • not-found vs. cross-tenant are both surfaced as 404 (no existence disclosure)
//
// It is framework-agnostic (no req/res) and delegates all persistence to AssessmentRepository.

import { assessmentRepository } from '../repositories/AssessmentRepository.js';
import { NotFoundError, ConflictError, BadRequestError } from '../lib/AppError.js';
import {
  REPORT_STATUS_TO_DB,
  REPORT_STATUS_FROM_DB,
  AREA_UNITS,
  VOLUME_UNITS,
  LINEAR_UNITS,
} from '../validators/assessment.dto.js';

export class AssessmentService {
  constructor(repo = assessmentRepository) {
    this.repo = repo;
  }

  /**
   * Paginated list of the tenant's assessments (assessment history when filtered by
   * building / year range).
   */
  async list(context, query = {}) {
    const { items, total, page, pageSize } = await this.repo.list(context, query);
    return {
      data: items.map(toApiAssessment),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /** Fetch one assessment or 404. */
  async getById(context, id) {
    const assessment = await this.repo.getById(context, id);
    if (!assessment) throw new NotFoundError('Assessment not found', 'ASSESSMENT_NOT_FOUND');
    return toApiAssessment(assessment);
  }

  /** Create an assessment. */
  async create(context, dto) {
    await this.#assertBuildingInTenant(context, dto.buildingId);
    if (dto.inspectorId) await this.#assertInspectorInTenant(context, dto.inspectorId);

    const assessmentYear =
      dto.assessmentYear ??
      (dto.assessmentDate ? new Date(dto.assessmentDate).getFullYear() : undefined);
    if (assessmentYear == null) {
      throw new BadRequestError('Provide assessmentYear or assessmentDate', {
        code: 'MISSING_ASSESSMENT_YEAR',
      });
    }
    const title = dto.title || `Assessment ${assessmentYear}`;

    if (await this.repo.tripleExists(context, { buildingId: dto.buildingId, assessmentYear, title })) {
      throw new ConflictError('An assessment with this year and title already exists for the building', {
        code: 'ASSESSMENT_DUPLICATE',
      });
    }

    const data = {
      ...mapAssessmentFields(dto),
      buildingId: dto.buildingId,
      assessmentYear,
      title,
      createdById: context.userId ?? null,
    };

    try {
      const created = await this.repo.create(context, data);
      return toApiAssessment(created);
    } catch (err) {
      throw mapPrismaError(err);
    }
  }

  /** Update an assessment (partial). 404 if not in-tenant. */
  async update(context, id, dto) {
    const existing = await this.repo.getById(context, id);
    if (!existing) throw new NotFoundError('Assessment not found', 'ASSESSMENT_NOT_FOUND');

    if (dto.buildingId !== undefined) await this.#assertBuildingInTenant(context, dto.buildingId);
    if (dto.inspectorId) await this.#assertInspectorInTenant(context, dto.inspectorId);

    const data = mapAssessmentFields(dto);
    // Resolve the (possibly changed) uniqueness triple and re-check it.
    const buildingId = dto.buildingId ?? existing.buildingId;
    let assessmentYear = existing.assessmentYear;
    if (dto.assessmentYear != null) {
      assessmentYear = dto.assessmentYear;
    } else if (dto.assessmentDate) {
      assessmentYear = new Date(dto.assessmentDate).getFullYear();
    }
    if (assessmentYear !== existing.assessmentYear) data.assessmentYear = assessmentYear;
    const title = dto.title || existing.title;
    if (dto.title) data.title = dto.title;

    if (await this.repo.tripleExists(context, { buildingId, assessmentYear, title, excludeId: id })) {
      throw new ConflictError('An assessment with this year and title already exists for the building', {
        code: 'ASSESSMENT_DUPLICATE',
      });
    }

    try {
      const updated = await this.repo.update(context, id, data);
      if (!updated) throw new NotFoundError('Assessment not found', 'ASSESSMENT_NOT_FOUND');
      return toApiAssessment(updated);
    } catch (err) {
      throw mapPrismaError(err);
    }
  }

  /** Soft-delete an assessment. 404 if not in-tenant. */
  async remove(context, id) {
    const count = await this.repo.softDelete(context, id);
    if (count === 0) throw new NotFoundError('Assessment not found', 'ASSESSMENT_NOT_FOUND');
  }

  /**
   * Long-term comparison across a building's assessment years: the condition trend plus a
   * per-year measurement roll-up. Backs side-by-side comparison of 2026 vs 2029 vs 2032.
   */
  async comparison(context, query) {
    await this.#assertBuildingInTenant(context, query.buildingId);
    const assessments = await this.repo.listForBuilding(context, query.buildingId, {
      yearFrom: query.yearFrom,
      yearTo: query.yearTo,
    });

    const ids = assessments.map((a) => a.id);
    const measurements = await this.repo.listMeasurementsForAssessments(context, ids);
    const byAssessment = new Map();
    for (const m of measurements) {
      const list = byAssessment.get(m.assessmentId) ?? [];
      list.push(m);
      byAssessment.set(m.assessmentId, list);
    }

    const timeline = assessments.map((a) => {
      const ms = byAssessment.get(a.id) ?? [];
      return {
        assessmentId: a.id,
        assessmentYear: a.assessmentYear,
        title: a.title,
        assessmentType: a.assessmentType ?? null,
        status: a.status,
        overallCondition: a.overallCondition ?? null,
        completedDate: a.completedDate,
        inspector: a.assignedTo
          ? { id: a.assignedTo.id, firstName: a.assignedTo.firstName, lastName: a.assignedTo.lastName }
          : null,
        measurementCount: ms.length,
        measurements: summarizeMeasurements(ms),
      };
    });

    return {
      buildingId: query.buildingId,
      building: assessments[0]?.building ?? null,
      count: timeline.length,
      conditionTrend: timeline.map((t) => ({
        assessmentYear: t.assessmentYear,
        overallCondition: t.overallCondition,
      })),
      timeline,
    };
  }

  // -- Assessment Reports -----------------------------------------------------

  async listReports(context, assessmentId, query = {}) {
    await this.getById(context, assessmentId); // tenant-scoped existence → 404
    const status = query.status ? REPORT_STATUS_TO_DB[query.status] : undefined;
    const reports = await this.repo.listReports(context, assessmentId, {
      reportType: query.reportType,
      status,
    });
    return { data: reports.map(toApiReport) };
  }

  async createReport(context, assessmentId, dto) {
    const assessment = await this.repo.getById(context, assessmentId);
    if (!assessment) throw new NotFoundError('Assessment not found', 'ASSESSMENT_NOT_FOUND');

    const dbStatus = REPORT_STATUS_TO_DB[dto.status];
    const data = {
      assessmentId,
      buildingId: assessment.buildingId,
      reportType: dto.reportType,
      title: dto.title,
      status: dbStatus,
      storageKey: dto.storageKey ?? null,
      payload: dto.payload ?? null,
      generatedById: context.userId ?? null,
      generatedAt: dbStatus === 'FINALIZED' ? new Date() : null,
    };
    const created = await this.repo.createReport(context, data);
    return toApiReport(created);
  }

  async updateReport(context, assessmentId, reportId, dto) {
    const existing = await this.repo.getReportById(context, assessmentId, reportId);
    if (!existing) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');

    const data = {};
    if (dto.reportType !== undefined) data.reportType = dto.reportType;
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.storageKey !== undefined) data.storageKey = dto.storageKey;
    if (dto.payload !== undefined) data.payload = dto.payload;
    if (dto.status !== undefined) {
      data.status = REPORT_STATUS_TO_DB[dto.status];
      // Stamp generatedAt the first time a report is finalized.
      if (data.status === 'FINALIZED' && !existing.generatedAt) data.generatedAt = new Date();
    }

    const updated = await this.repo.updateReport(context, assessmentId, reportId, data);
    if (!updated) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
    return toApiReport(updated);
  }

  // -- Measurements -----------------------------------------------------------

  async listMeasurements(context, assessmentId, query = {}) {
    await this.getById(context, assessmentId); // 404 if not in-tenant
    const measurements = await this.repo.listMeasurements(context, assessmentId, query);
    return { data: measurements.map(toApiMeasurement) };
  }

  async createMeasurement(context, assessmentId, dto) {
    const assessment = await this.repo.getById(context, assessmentId);
    if (!assessment) throw new NotFoundError('Assessment not found', 'ASSESSMENT_NOT_FOUND');

    if (dto.floorId) {
      const ok = await this.repo.floorExists(context, dto.floorId, assessment.buildingId);
      if (!ok) {
        throw new BadRequestError('floorId does not reference a floor in this building', {
          code: 'INVALID_FLOOR',
        });
      }
    }

    const data = {
      assessmentId,
      buildingId: assessment.buildingId,
      floorId: dto.floorId ?? null,
      scope: dto.scope,
      type: dto.type,
      value: dto.value,
      unit: dto.unit,
      geometry: dto.geometry ?? null,
      notes: dto.notes ?? null,
      capturedById: context.userId ?? null,
    };
    const created = await this.repo.createMeasurement(context, data);
    return toApiMeasurement(created);
  }

  /**
   * Area / volume / dimension roll-up for an assessment's measurements, split by scope
   * (Interior vs Exterior). Delivers the "Area Calculations" / "Volume Calculations"
   * support — totals are kept per unit so mixed units are never silently added.
   */
  async measurementSummary(context, assessmentId) {
    await this.getById(context, assessmentId); // 404 if not in-tenant
    const measurements = await this.repo.listMeasurements(context, assessmentId);
    return {
      assessmentId,
      totalMeasurements: measurements.length,
      byScope: summarizeMeasurements(measurements),
    };
  }

  // -------------------------------------------------------------------------

  async #assertBuildingInTenant(context, buildingId) {
    const exists = await this.repo.buildingExists(context, buildingId);
    if (!exists) {
      throw new BadRequestError('buildingId does not reference a building in this company', {
        code: 'INVALID_BUILDING',
      });
    }
  }

  async #assertInspectorInTenant(context, inspectorId) {
    const exists = await this.repo.userExists(context, inspectorId);
    if (!exists) {
      throw new BadRequestError('inspectorId does not reference an active user in this company', {
        code: 'INVALID_INSPECTOR',
      });
    }
  }
}

/**
 * Map the validated DTO onto Prisma `Assessment` columns for the keys present in the DTO
 * (works for both create and update). Renames: assessmentDate → scheduledDate,
 * inspectorId → assignedToId. assessmentYear/title are handled by the caller.
 */
export function mapAssessmentFields(dto) {
  const data = {};
  if (dto.buildingId !== undefined) data.buildingId = dto.buildingId;
  if (dto.status !== undefined) data.status = dto.status;
  if (dto.assessmentType !== undefined) data.assessmentType = dto.assessmentType;
  if (dto.summary !== undefined) data.summary = dto.summary;
  if (dto.findings !== undefined) data.findings = dto.findings;
  if (dto.recommendations !== undefined) data.recommendations = dto.recommendations;
  if (dto.overallCondition !== undefined) data.overallCondition = dto.overallCondition;
  if (dto.assessmentDate !== undefined) data.scheduledDate = dto.assessmentDate;
  if (dto.completedDate !== undefined) data.completedDate = dto.completedDate;
  if (dto.inspectorId !== undefined) data.assignedToId = dto.inspectorId;
  return data;
}

/** Classify a measurement unit as an area, volume or (linear) dimension. */
export function classifyUnit(unit) {
  if (AREA_UNITS.includes(unit)) return 'area';
  if (VOLUME_UNITS.includes(unit)) return 'volume';
  if (LINEAR_UNITS.includes(unit)) return 'dimension';
  return 'other';
}

/**
 * Roll up measurements into per-scope (INTERIOR/EXTERIOR) totals, keeping a per-unit
 * breakdown for area / volume / dimension so values in different units are never summed.
 */
export function summarizeMeasurements(measurements = []) {
  const make = () => ({ count: 0, area: {}, volume: {}, dimension: {} });
  const out = { INTERIOR: make(), EXTERIOR: make() };
  for (const m of measurements) {
    const bucket = out[m.scope] ?? (out[m.scope] = make());
    bucket.count += 1;
    const cls = classifyUnit(m.unit);
    if (cls === 'other') continue;
    bucket[cls][m.unit] = (bucket[cls][m.unit] ?? 0) + Number(m.value);
  }
  return out;
}

/** Translate known Prisma errors to AppErrors. P2002 = the uniqueness triple → 409. */
function mapPrismaError(err) {
  if (err?.code === 'P2002') {
    return new ConflictError('An assessment with this year and title already exists for the building', {
      code: 'ASSESSMENT_DUPLICATE',
    });
  }
  return err;
}

/** Shape a Prisma Assessment row for the API (renames + relation projections). */
export function toApiAssessment(a) {
  if (!a) return a;
  return {
    id: a.id,
    buildingId: a.buildingId,
    building: a.building ?? undefined,
    assessmentYear: a.assessmentYear,
    title: a.title,
    assessmentType: a.assessmentType ?? null,
    status: a.status,
    assessmentDate: a.scheduledDate, // API "Assessment Date" ← scheduledDate
    completedDate: a.completedDate,
    inspectorId: a.assignedToId,
    inspector: a.assignedTo ?? undefined,
    createdById: a.createdById,
    createdBy: a.createdBy ?? undefined,
    summary: a.summary ?? null,
    findings: a.findings ?? null,
    recommendations: a.recommendations ?? null,
    overallCondition: a.overallCondition ?? null,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/** Shape an AssessmentReport row for the API (DB status → API Draft/Final/Archived). */
export function toApiReport(r) {
  if (!r) return r;
  return {
    id: r.id,
    assessmentId: r.assessmentId,
    buildingId: r.buildingId,
    reportType: r.reportType,
    status: REPORT_STATUS_FROM_DB[r.status] ?? r.status,
    title: r.title,
    storageKey: r.storageKey,
    payload: r.payload ?? null,
    generatedById: r.generatedById,
    generatedAt: r.generatedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** Shape a Measurement row for the API (Decimal value → number). */
export function toApiMeasurement(m) {
  if (!m) return m;
  return {
    id: m.id,
    assessmentId: m.assessmentId,
    buildingId: m.buildingId,
    floorId: m.floorId ?? null,
    scope: m.scope,
    type: m.type,
    value: m.value == null ? null : Number(m.value),
    unit: m.unit,
    geometry: m.geometry ?? null,
    notes: m.notes ?? null,
    capturedById: m.capturedById,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

export const assessmentService = new AssessmentService();
export default assessmentService;

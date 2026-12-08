// ASC 3D Takeoff — ReserveFundService.
//
// Business logic for the Reserve Fund Planning module — the client's core product. A plan
// is a long-horizon funding model for one building; items are its per-year line entries.
// Controllers stay thin: they pass the TenantContext + validated DTO here and get back
// API-ready objects. This layer owns the rules NOT expressible in a Zod schema or a DB
// constraint:
//   • buildingId must reference a building IN THE SAME tenant (building scoping)
//   • assessmentId / item.assetId must reference rows in the SAME building
//   • an item's year must fall inside the plan's forecast window
//   • plans can be GENERATED from the building's assets (replacement forecasting), driven by
//     remaining useful life, expected lifespan, replacement cost and inflation
//   • the funding schedule (forecast years, CapEx, balances, funding requirement) is COMPUTED
//   • not-found vs. cross-tenant are both surfaced as 404 (no existence disclosure)
//
// All quantitative work lives in ./reserveFund.calc.js (pure functions); this layer wires
// those to tenant-scoped persistence via ReserveFundRepository.

import { reserveFundRepository } from '../repositories/ReserveFundRepository.js';
import { NotFoundError, ConflictError, BadRequestError } from '../lib/AppError.js';
import {
  buildForecast,
  assetReplacementSchedule,
  round2,
} from './reserveFund.calc.js';
import { parseSpreadsheet } from '../reserveFunds/spreadsheetParser.js';
import { analyzeImport as computeAnalysis, analysisBrief } from './reserveFund.analysis.js';
import { aiConfigService } from './AiConfigService.js';
import { resolveProvider } from '../ai/providers/registry.js';

const RETIRED_ASSET_STATUSES = new Set(['REPLACED', 'DECOMMISSIONED']);

const IMPORT_SYSTEM = [
  'You are a reserve-fund analyst. You are given the NUMBERS already computed from an imported',
  'capital-plan spreadsheet (totals, year-on-year increases, trends, category shares).',
  'Write a short, plain-language analysis for a quantity surveyor: the notable annual increases,',
  'the income and expense trends, and which categories dominate. Use ONLY the figures provided —',
  'do not invent numbers, and quote the ones you cite. 4–8 sentences.',
].join(' ');

export class ReserveFundService {
  constructor(repo = reserveFundRepository, { configService = aiConfigService, deps = {} } = {}) {
    this.repo = repo;
    this.configService = configService;
    this.deps = deps;
  }

  /** Paginated list of the tenant's reserve fund plans. */
  async list(context, query = {}) {
    const { items, total, page, pageSize } = await this.repo.list(context, query);
    return {
      data: items.map(toApiPlan),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /** Fetch one plan (with items) or 404. */
  async getById(context, id) {
    const plan = await this.repo.getById(context, id);
    if (!plan) throw new NotFoundError('Reserve fund plan not found', 'RESERVE_FUND_NOT_FOUND');
    return toApiPlan(plan);
  }

  /** Create a plan. */
  async create(context, dto) {
    await this.#assertBuildingInTenant(context, dto.buildingId);
    if (dto.assessmentId) {
      await this.#assertAssessmentInBuilding(context, dto.assessmentId, dto.buildingId);
    }

    const data = {
      buildingId: dto.buildingId,
      assessmentId: dto.assessmentId ?? null,
      name: dto.name,
      planStartYear: dto.planStartYear,
      horizonYears: dto.horizonYears,
      openingBalance: dto.openingBalance,
      inflationRate: dto.inflationRate,
      interestRate: dto.interestRate,
      createdById: context.userId ?? null,
    };
    const created = await this.repo.create(context, data);
    return toApiPlan(created);
  }

  /** Update a plan (partial). 404 if not in-tenant. */
  async update(context, id, dto) {
    const existing = await this.repo.getHeaderById(context, id);
    if (!existing) throw new NotFoundError('Reserve fund plan not found', 'RESERVE_FUND_NOT_FOUND');

    const buildingId = dto.buildingId ?? existing.buildingId;
    if (dto.buildingId !== undefined) await this.#assertBuildingInTenant(context, dto.buildingId);
    if (dto.assessmentId) await this.#assertAssessmentInBuilding(context, dto.assessmentId, buildingId);

    const data = {};
    for (const key of [
      'buildingId',
      'name',
      'planStartYear',
      'horizonYears',
      'openingBalance',
      'inflationRate',
      'interestRate',
    ]) {
      if (dto[key] !== undefined) data[key] = dto[key];
    }
    if (dto.assessmentId !== undefined) data.assessmentId = dto.assessmentId;

    const updated = await this.repo.update(context, id, data);
    if (!updated) throw new NotFoundError('Reserve fund plan not found', 'RESERVE_FUND_NOT_FOUND');
    return toApiPlan(updated);
  }

  /** Archive a plan (soft-delete — preserved, recoverable). 404 if not in-tenant. */
  async remove(context, id) {
    const count = await this.repo.softDelete(context, id);
    if (count === 0) throw new NotFoundError('Reserve fund plan not found', 'RESERVE_FUND_NOT_FOUND');
  }

  /** Restore an archived plan. 404 if there is no archived plan with this id in-tenant. */
  async restore(context, id) {
    const count = await this.repo.restore(context, id);
    if (count === 0) throw new NotFoundError('Archived reserve fund plan not found', 'RESERVE_FUND_NOT_FOUND');
    return this.getById(context, id);
  }

  // -- Reserve Fund Items -----------------------------------------------------

  async listItems(context, planId, query = {}) {
    await this.#getPlanHeaderOr404(context, planId);
    const items = await this.repo.listItems(context, planId, query);
    return { data: items.map(toApiItem) };
  }

  async createItem(context, planId, dto) {
    const plan = await this.#getPlanHeaderOr404(context, planId);
    this.#assertYearInWindow(plan, dto.year);
    if (dto.assetId) await this.#assertAssetInBuilding(context, dto.assetId, plan.buildingId);

    const data = {
      planId,
      assetId: dto.assetId ?? null,
      year: dto.year,
      description: dto.description ?? null,
      expense: dto.expense,
      contribution: dto.contribution,
    };
    try {
      const created = await this.repo.createItem(context, data);
      return toApiItem(created);
    } catch (err) {
      throw mapItemPrismaError(err);
    }
  }

  async updateItem(context, planId, itemId, dto) {
    const plan = await this.#getPlanHeaderOr404(context, planId);
    const existing = await this.repo.getItemById(context, planId, itemId);
    if (!existing) throw new NotFoundError('Reserve fund item not found', 'RESERVE_FUND_ITEM_NOT_FOUND');

    if (dto.year !== undefined) this.#assertYearInWindow(plan, dto.year);
    if (dto.assetId) await this.#assertAssetInBuilding(context, dto.assetId, plan.buildingId);

    const data = {};
    for (const key of ['assetId', 'year', 'description', 'expense', 'contribution']) {
      if (dto[key] !== undefined) data[key] = dto[key];
    }
    try {
      const updated = await this.repo.updateItem(context, planId, itemId, data);
      if (!updated) throw new NotFoundError('Reserve fund item not found', 'RESERVE_FUND_ITEM_NOT_FOUND');
      return toApiItem(updated);
    } catch (err) {
      throw mapItemPrismaError(err);
    }
  }

  async removeItem(context, planId, itemId) {
    await this.#getPlanHeaderOr404(context, planId);
    const count = await this.repo.deleteItem(context, planId, itemId);
    if (count === 0) throw new NotFoundError('Reserve fund item not found', 'RESERVE_FUND_ITEM_NOT_FOUND');
  }

  // -- Generation + forecast --------------------------------------------------

  /**
   * Generate replacement-forecast items from the building's assets. For each forecastable
   * asset (known expected life + replacement cost) we schedule its replacement(s) within the
   * plan horizon, inflating cost to each replacement year, and write one item per occurrence.
   *
   * `mode: 'replace'` (default) clears existing asset-linked items first; `'append'` keeps
   * them. Manual (asset-less) items are never touched.
   */
  async generate(context, planId, opts = {}) {
    const plan = await this.#getPlanHeaderOr404(context, planId);
    const { mode = 'replace', includeRetired = false } = opts;

    const assets = await this.repo.listBuildingAssets(context, plan.buildingId);
    const schedule = [];
    let skipped = 0;
    for (const asset of assets) {
      if (!includeRetired && RETIRED_ASSET_STATUSES.has(asset.status)) {
        skipped += 1;
        continue;
      }
      const occurrences = assetReplacementSchedule(asset, {
        baseYear: plan.planStartYear,
        horizonYears: plan.horizonYears,
        inflationRate: Number(plan.inflationRate) || 0,
      });
      if (occurrences.length === 0) skipped += 1;
      schedule.push(...occurrences);
    }

    if (mode === 'replace') {
      await this.repo.deleteGeneratedItems(context, planId);
    }

    const rows = schedule.map((s) => ({
      planId,
      assetId: s.assetId,
      year: s.year,
      description: `Replacement: ${s.name}`,
      expense: s.projectedCost,
      contribution: 0,
    }));
    const created = await this.repo.createManyItems(context, rows);

    const items = await this.repo.listItems(context, planId);
    return {
      planId,
      mode,
      assetsConsidered: assets.length,
      assetsSkipped: skipped,
      itemsCreated: created,
      replacementForecast: schedule,
      forecast: buildForecast(toCalcPlan(plan), items),
    };
  }

  /**
   * Year-by-year funding projection (forecast years, CapEx projections, balances, funding
   * requirement). `funding: 'as_entered'` uses the contributions on the items; `'level'`
   * uses the computed level (fully-funded) contribution.
   */
  async forecast(context, planId, { funding = 'as_entered' } = {}) {
    const plan = await this.#getPlanHeaderOr404(context, planId);
    const items = await this.repo.listItems(context, planId);
    return {
      planId,
      buildingId: plan.buildingId,
      ...buildForecast(toCalcPlan(plan), items, { funding }),
    };
  }

  // -- Spreadsheet import + AI analysis --------------------------------------

  /**
   * Import an existing Reserve Fund / Capital Asset Planning spreadsheet onto a plan.
   *
   * The file is parsed dynamically (no fixed layout assumed), stored as the plan's `importedData`,
   * and analysed straight away — deterministically always, and with an AI narrative when a provider
   * is connected. The plan's manual items are left untouched: the import is an additional,
   * spreadsheet-shaped view alongside them, exactly as the brief asks.
   */
  async importSpreadsheet(context, planId, { content, filename = '', mime = '' } = {}) {
    await this.#getPlanHeaderOr404(context, planId);

    const decoded = decodeDataUrl(content);
    if (!decoded) {
      throw new BadRequestError('Expected the spreadsheet as a base64 data URL in `content`.', {
        code: 'RESERVE_FUND_IMPORT_CONTENT_INVALID',
      });
    }

    let imported;
    try {
      imported = await parseSpreadsheet(decoded.buffer, { mime: mime || decoded.mime, filename });
    } catch (error) {
      // Parser failures carry an actionable code + message — surface them as a 400, not a 500.
      throw new BadRequestError(error.message, { code: error.code || 'RESERVE_FUND_IMPORT_FAILED' });
    }

    imported.importedAt = new Date().toISOString();
    imported.filename = filename || null;

    const analysis = await this.#analyze(context, imported);

    const updated = await this.repo.update(context, planId, {
      importedData: imported,
      aiAnalysis: analysis,
    });
    if (!updated) throw new NotFoundError('Reserve fund plan not found', 'RESERVE_FUND_NOT_FOUND');
    return toApiPlan(updated);
  }

  /** Re-run the analysis on already-imported data (e.g. after connecting an AI provider). */
  async analyzeImport(context, planId) {
    const plan = await this.#getPlanHeaderOr404(context, planId);
    if (!plan.importedData) {
      throw new BadRequestError('This plan has no imported spreadsheet to analyse.', {
        code: 'RESERVE_FUND_IMPORT_MISSING',
      });
    }
    const analysis = await this.#analyze(context, plan.importedData);
    const updated = await this.repo.update(context, planId, { aiAnalysis: analysis });
    return toApiPlan(updated);
  }

  /** Deterministic analysis, plus an AI narrative when a provider is connected (never required). */
  async #analyze(context, imported) {
    const analysis = computeAnalysis(imported);
    analysis.narrative = null;
    analysis.ai = { ran: false, provider: null, model: null, reason: null };

    const resolved = await this.configService.resolve(context);
    if (!resolved.configured) {
      analysis.method = 'deterministic';
      analysis.ai.reason = resolved.reason;
      return analysis;
    }

    try {
      const { provider } = resolveProvider(resolved.config, this.deps);
      const response = await provider.complete({
        system: IMPORT_SYSTEM,
        prompt: `FIGURES\n${analysisBrief(imported, analysis)}\n\nWrite the analysis.`,
        json: false,
        maxTokens: Math.min(resolved.config.maxTokens ?? 1200, 1200),
        temperature: resolved.config.temperature ?? 0,
      });
      analysis.narrative = String(response.text || '').trim() || null;
      analysis.method = 'deterministic+ai';
      analysis.ai = { ran: true, provider: provider.name, model: provider.model, reason: null };
    } catch (error) {
      // The AI narrative is a bonus; its failure must not lose the deterministic analysis.
      analysis.method = 'deterministic';
      analysis.ai = { ran: false, provider: resolved.provider, model: null, reason: error.message };
    }
    return analysis;
  }

  // -------------------------------------------------------------------------

  async #getPlanHeaderOr404(context, planId) {
    const plan = await this.repo.getHeaderById(context, planId);
    if (!plan) throw new NotFoundError('Reserve fund plan not found', 'RESERVE_FUND_NOT_FOUND');
    return plan;
  }

  #assertYearInWindow(plan, year) {
    const last = plan.planStartYear + plan.horizonYears - 1;
    if (year < plan.planStartYear || year > last) {
      throw new BadRequestError(
        `year must be within the plan window ${plan.planStartYear}–${last}`,
        { code: 'ITEM_YEAR_OUT_OF_RANGE' }
      );
    }
  }

  async #assertBuildingInTenant(context, buildingId) {
    const exists = await this.repo.buildingExists(context, buildingId);
    if (!exists) {
      throw new BadRequestError('buildingId does not reference a building in this company', {
        code: 'INVALID_BUILDING',
      });
    }
  }

  async #assertAssessmentInBuilding(context, assessmentId, buildingId) {
    const ok = await this.repo.assessmentInBuilding(context, assessmentId, buildingId);
    if (!ok) {
      throw new BadRequestError('assessmentId does not reference an assessment for this building', {
        code: 'INVALID_ASSESSMENT',
      });
    }
  }

  async #assertAssetInBuilding(context, assetId, buildingId) {
    const ok = await this.repo.assetInBuilding(context, assetId, buildingId);
    if (!ok) {
      throw new BadRequestError('assetId does not reference an asset in this building', {
        code: 'INVALID_ASSET',
      });
    }
  }
}

/** A base64 data URL → { buffer, mime }, or null if it is not one. */
function decodeDataUrl(value) {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(String(value ?? ''));
  if (!match) return null;
  return {
    mime: match[1].toLowerCase(),
    buffer: match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8'),
  };
}

/** Normalize a Prisma plan row (Decimals → numbers) for the calculation layer. */
function toCalcPlan(plan) {
  return {
    planStartYear: plan.planStartYear,
    horizonYears: plan.horizonYears,
    openingBalance: Number(plan.openingBalance) || 0,
    inflationRate: Number(plan.inflationRate) || 0,
    interestRate: Number(plan.interestRate) || 0,
  };
}

/** Shape a Prisma ReserveFundPlan row for the API (Decimals → numbers; relations projected). */
export function toApiPlan(p) {
  if (!p) return p;
  return {
    id: p.id,
    buildingId: p.buildingId,
    building: p.building ?? undefined,
    assessmentId: p.assessmentId ?? null,
    name: p.name,
    planStartYear: p.planStartYear,
    horizonYears: p.horizonYears,
    openingBalance: p.openingBalance == null ? 0 : Number(p.openingBalance),
    inflationRate: p.inflationRate == null ? 0 : Number(p.inflationRate),
    interestRate: p.interestRate == null ? 0 : Number(p.interestRate),
    // The imported spreadsheet (dynamic structure) and its analysis, when present.
    importedData: p.importedData ?? null,
    aiAnalysis: p.aiAnalysis ?? null,
    itemCount: p._count?.items,
    items: Array.isArray(p.items) ? p.items.map(toApiItem) : undefined,
    createdById: p.createdById,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/** Shape a Prisma ReserveFundItem row for the API (Decimals → numbers). */
export function toApiItem(it) {
  if (!it) return it;
  return {
    id: it.id,
    planId: it.planId,
    assetId: it.assetId ?? null,
    year: it.year,
    description: it.description ?? null,
    expense: it.expense == null ? 0 : Number(it.expense),
    contribution: it.contribution == null ? 0 : Number(it.contribution),
    closingBalance: it.closingBalance == null ? null : Number(it.closingBalance),
    createdAt: it.createdAt,
    updatedAt: it.updatedAt,
  };
}

/** P2002 on items = the [planId, year, assetId] uniqueness → 409. */
function mapItemPrismaError(err) {
  if (err?.code === 'P2002') {
    return new ConflictError('A reserve fund item for this asset and year already exists', {
      code: 'RESERVE_FUND_ITEM_DUPLICATE',
    });
  }
  return err;
}

export const reserveFundService = new ReserveFundService();
export default reserveFundService;

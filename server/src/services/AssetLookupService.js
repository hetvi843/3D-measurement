// ASC 3D Takeoff — AssetLookupService.
//
// Business logic for the configurable lookups (asset Category / Type / Condition / Manufacturer
// and the building ontology). One generic pipeline driven by lookup.config: validate →
// duplicate-guard → persist. Tenant isolation + global-lookup read-union are handled by the
// repository/scoped client; this layer owns the friendly errors (duplicate key, in-use
// manufacturer, 404) and — for kinds that declare `overrides` — a company's private rename /
// unpublish of a SHARED row (see #overrideGlobal).

import { assetLookupRepository } from '../repositories/AssetLookupRepository.js';
import { LOOKUP_KINDS } from '../assetLookups/lookup.config.js';
import { applyOverride, withOverrides } from '../assetLookups/overrides.js';
import { NotFoundError, BadRequestError, ConflictError } from '../lib/AppError.js';

function configFor(kind) {
  const cfg = LOOKUP_KINDS[kind];
  if (!cfg) throw new NotFoundError('Unknown lookup type', 'UNKNOWN_LOOKUP');
  return cfg;
}

// Parse a body with a Zod schema, surfacing the first issue as a 400 (mirrors the shape the
// validate middleware produces, so the client error handling is consistent).
function parse(schema, body) {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new BadRequestError(issue?.message || 'Invalid request body', {
      code: 'VALIDATION_ERROR',
      details: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}

export class AssetLookupService {
  constructor(repo = assetLookupRepository) {
    this.repo = repo;
  }

  async list(context, kind, query = {}) {
    const cfg = configFor(kind);
    // Hierarchical lookups (subtypes) can be filtered to a parent via ?parentId=.
    const where = {};
    if (cfg.parentField && query.parentId) where[cfg.parentField] = query.parentId;
    const rows = await this.repo.list(context, cfg.model, { where, orderBy: cfg.orderBy });
    return { data: await withOverrides(this.repo, context, cfg.overrides, rows.map(cfg.toApi)) };
  }

  async create(context, kind, body) {
    const cfg = configFor(kind);
    const data = parse(cfg.createSchema, body);
    await this.#assertUnique(context, cfg, data[cfg.key], null, this.#parentScope(cfg, data));
    try {
      const row = await this.repo.create(context, cfg.model, data);
      return cfg.toApi(row);
    } catch (err) {
      throw this.#mapPrismaError(err, cfg);
    }
  }

  async update(context, kind, id, body) {
    const cfg = configFor(kind);

    // A GLOBAL (shared) row is read-only to a tenant — editing it would rewrite every other
    // company's vocabulary. If the kind supports overrides, the edit is recorded as THIS
    // company's private rename / unpublish against the same id instead of being rejected.
    if (cfg.overrides && context?.isScoped) {
      const existing = await this.repo.getById(context, cfg.model, id);
      if (!existing) throw new NotFoundError(`${cfg.label} not found`, 'LOOKUP_NOT_FOUND');
      if (existing.companyId == null) return this.#overrideGlobal(context, cfg, existing, body);
    }

    const data = parse(cfg.updateSchema, body);
    if (data[cfg.key] !== undefined) {
      // For a parent-scoped lookup, resolve the parent (from the body or the existing row) so
      // uniqueness stays scoped correctly on edit.
      let parentScope = this.#parentScope(cfg, data);
      if (cfg.parentField && data[cfg.parentField] === undefined) {
        const existing = await this.repo.getById(context, cfg.model, id);
        if (existing) parentScope = { [cfg.parentField]: existing[cfg.parentField] };
      }
      await this.#assertUnique(context, cfg, data[cfg.key], id, parentScope);
    }
    let row;
    try {
      row = await this.repo.update(context, cfg.model, id, data);
    } catch (err) {
      throw this.#mapPrismaError(err, cfg);
    }
    // null → no tenant-owned row matched (missing, or a read-only global lookup).
    if (!row) throw new NotFoundError(`${cfg.label} not found`, 'LOOKUP_NOT_FOUND');
    return cfg.toApi(row);
  }

  async remove(context, kind, id) {
    const cfg = configFor(kind);
    // A shared row belongs to the platform, not to this company. Say so — and point at the
    // action that DOES achieve what the user wants without destroying anyone's history.
    if (cfg.overrides && context?.isScoped) {
      const existing = await this.repo.getById(context, cfg.model, id);
      if (existing && existing.companyId == null) {
        throw new ConflictError(
          `“${existing.name}” is a shared ${cfg.label.toLowerCase()} and cannot be deleted. ` +
            'Unpublish it to hide it from your company without affecting existing records.',
          { code: 'LOOKUP_GLOBAL_READONLY' }
        );
      }
    }
    let count;
    try {
      count = await this.repo.delete(context, cfg.model, id);
    } catch (err) {
      // FK RESTRICT (e.g. a manufacturer still referenced by an asset) → friendly 409.
      if (err?.code === 'P2003') {
        throw new ConflictError(
          `This ${cfg.label.toLowerCase()} is in use by one or more assets and cannot be deleted`,
          { code: 'LOOKUP_IN_USE' }
        );
      }
      throw err;
    }
    if (count === 0) throw new NotFoundError(`${cfg.label} not found`, 'LOOKUP_NOT_FOUND');
  }

  // --- per-company overrides of a GLOBAL lookup row (TASK 3) -----------------
  //
  // Renaming and unpublishing are the two things a company must be able to do to the shared
  // ontology it did not create. Both are recorded against the element type's OWN id (see
  // assetLookups/overrides.js, which the AI pipeline reads through too), so nothing is copied,
  // no id changes, and every measurement / asset / AI mapping / report that already references
  // it keeps working. Unpublishing hides the element from the pickers — it never deletes it and
  // never touches the records already classified with it.

  async #overrideGlobal(context, cfg, existing, body) {
    const allowed = cfg.overrides.fields;
    const data = parse(cfg.updateSchema, body);
    const rejected = Object.keys(data).filter((k) => !allowed.includes(k));
    if (rejected.length) {
      throw new BadRequestError(
        `A shared ${cfg.label.toLowerCase()} can only be renamed or unpublished for your company ` +
          `(${allowed.join(', ')}). Create your own to change ${rejected.join(', ')}.`,
        { code: 'LOOKUP_GLOBAL_READONLY', details: rejected.map((path) => ({ path, message: 'Not overridable' })) }
      );
    }
    const override = await this.repo.upsert(
      context,
      cfg.overrides.model,
      { [cfg.overrides.refField]: existing.id },
      data
    );
    return applyOverride(cfg.overrides, cfg.toApi(existing), override);
  }

  // The parent-scope filter for a hierarchical lookup (e.g. a subtype's buildingElementTypeId),
  // so uniqueness and duplicate detection are narrowed to the parent. {} for flat lookups.
  #parentScope(cfg, data) {
    if (cfg.parentField && data[cfg.parentField] != null) {
      return { [cfg.parentField]: data[cfg.parentField] };
    }
    return {};
  }

  // Duplicate natural key (code/name) within the tenant's OWN rows (and parent scope, for
  // hierarchical lookups) → friendly 409.
  async #assertUnique(context, cfg, value, excludeId = null, extraWhere = {}) {
    if (value == null) return;
    const existing = await this.repo.findByKey(context, cfg.model, cfg.key, value, excludeId, extraWhere);
    if (existing) {
      throw new ConflictError(`A ${cfg.label.toLowerCase()} with this ${cfg.key} already exists`, {
        code: 'LOOKUP_DUPLICATE',
      });
    }
  }

  #mapPrismaError(err, cfg) {
    if (err?.code === 'P2002') {
      return new ConflictError(`A ${cfg.label.toLowerCase()} with this ${cfg.key} already exists`, {
        code: 'LOOKUP_DUPLICATE',
      });
    }
    return err;
  }
}

export const assetLookupService = new AssetLookupService();
export default assetLookupService;

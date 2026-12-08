// ASC 3D Takeoff — AssetLookupRepository.
//
// Generic, tenant-scoped data access for the configurable lookups (asset Category / Type /
// Condition / Manufacturer and the building ontology). `model` is the Prisma model name from
// lookup.config, so the same three methods serve every kind — including a kind's per-company
// override rows. Reads see the tenant's
// own rows AND global (companyId = NULL) lookups (the scoped client unions them). Writes are
// stamped with the tenant's companyId, so a tenant can only ever create/edit/delete its OWN
// rows — global rows are read-only to a scoped tenant (a super-admin session manages those).

import { scopedTransaction } from '../tenancy/withRlsContext.js';

export class AssetLookupRepository {
  // `where` narrows the list (e.g. subtypes scoped to a parent element type); `orderBy`
  // defaults to name but hierarchy lookups sort by displayOrder then name.
  list(context, model, { where = {}, orderBy = { name: 'asc' } } = {}) {
    return scopedTransaction(context, (db) => db[model].findMany({ where, orderBy }));
  }

  getById(context, model, id) {
    return scopedTransaction(context, (db) => db[model].findFirst({ where: { id } }));
  }

  // Duplicate check on the natural key (code or name), case-insensitive, within the tenant's
  // OWN rows only (excludes global lookups so a tenant may shadow a global code if desired).
  // `extraWhere` narrows the scope for hierarchical lookups (a subtype's code is unique only
  // WITHIN its parent element type, so the parent id is added here).
  findByKey(context, model, key, value, excludeId = null, extraWhere = {}) {
    return scopedTransaction(context, (db) =>
      db[model].findFirst({
        where: {
          [key]: { equals: value, mode: 'insensitive' },
          ...extraWhere,
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
      })
    );
  }

  create(context, model, data) {
    return scopedTransaction(context, (db) => db[model].create({ data }));
  }

  // Create-or-update the single row matching `where` (used for a company's override of a global
  // lookup row — one per company per element type). `where` doubles as the identity of the row,
  // so the create path re-uses it; companyId is stamped by the scoped client either way. Kept on
  // the filter forms (updateMany/create/findFirst) because tenantClient blocks upsert on a
  // tenant model — a unique `where` cannot be narrowed with companyId.
  upsert(context, model, where, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db[model].updateMany({ where, data });
      if (count === 0) await db[model].create({ data: { ...where, ...data } });
      return db[model].findFirst({ where });
    });
  }

  update(context, model, id, data) {
    return scopedTransaction(context, async (db) => {
      const { count } = await db[model].updateMany({ where: { id }, data });
      if (count === 0) return null;
      return db[model].findFirst({ where: { id } });
    });
  }

  async delete(context, model, id) {
    const { count } = await scopedTransaction(context, (db) =>
      db[model].deleteMany({ where: { id } })
    );
    return count;
  }
}

export const assetLookupRepository = new AssetLookupRepository();
export default assetLookupRepository;

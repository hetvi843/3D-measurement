// ASC 3D Takeoff — SearchRepository.
//
// Read-only, tenant-scoped persistence for the header Global Search. A single
// `scopedTransaction` fans out across the five searchable entity types (projects,
// takeoff drawings, buildings, assets, assessments) so one HTTP round-trip covers the
// whole search — no per-type client requests. Like every repository here, companyId is
// injected by the scoped client + enforced by RLS, so it never appears in the filters.
//
// Only the safe filter form (findMany) is used, each capped with `take` so a broad term
// can never return an unbounded result set.

import { scopedTransaction } from '../tenancy/withRlsContext.js';

// How many hits to return per entity group (grouped results stay short + skimmable).
const LIMIT_PER_TYPE = 6;

export class SearchRepository {
  /**
   * Run the same term against every searchable entity, in one transaction.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} q free-text term (already trimmed/validated)
   * @returns {Promise<{ projects, drawings, buildings, assets, assessments }>}
   */
  search(context, q) {
    const contains = { contains: q, mode: 'insensitive' };
    const take = LIMIT_PER_TYPE;

    return scopedTransaction(context, async (db) => {
      const [projects, drawings, buildings, assets, assessments] = await Promise.all([
        db.project.findMany({
          where: { deletedAt: null, name: contains },
          select: { id: true, name: true, status: true },
          orderBy: { name: 'asc' },
          take,
        }),
        db.takeoffDrawing.findMany({
          where: {
            deletedAt: null,
            OR: [{ name: contains }, { originalFileName: contains }],
          },
          select: { id: true, name: true, projectId: true, pageCount: true },
          orderBy: { updatedAt: 'desc' },
          take,
        }),
        db.building.findMany({
          where: { deletedAt: null, OR: [{ name: contains }, { code: contains }] },
          select: { id: true, name: true, code: true, city: true },
          orderBy: { name: 'asc' },
          take,
        }),
        db.asset.findMany({
          where: {
            deletedAt: null,
            OR: [
              { name: contains },
              { modelNumber: contains },
              { serialNumber: contains },
              { manufacturer: contains }, // legacy free-text (older rows)
              { manufacturerRef: { name: contains } }, // configurable manufacturer lookup
            ],
          },
          select: {
            id: true,
            name: true,
            manufacturer: true,
            status: true,
            manufacturerRef: { select: { name: true } },
          },
          orderBy: { name: 'asc' },
          take,
        }),
        db.assessment.findMany({
          where: { deletedAt: null, OR: [{ title: contains }, { summary: contains }] },
          select: { id: true, title: true, assessmentYear: true, status: true },
          orderBy: { createdAt: 'desc' },
          take,
        }),
      ]);

      return { projects, drawings, buildings, assets, assessments };
    });
  }
}

export const searchRepository = new SearchRepository();
export default searchRepository;

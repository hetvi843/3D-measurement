// ASC 3D Takeoff — SearchService.
//
// Business logic for the header Global Search: it turns the raw rows from
// SearchRepository into UI-ready, grouped result items. Each item is normalized to the
// same lean shape ({ id, title, subtitle, to }) so the client renders every group the
// same way and can navigate straight to the record via `to` (a client-side route path).
//
// Framework-agnostic (no req/res). Drawings live under a project, so a drawing result
// routes to its project's detail page (where Drawing Management is embedded).

import { searchRepository } from '../repositories/SearchRepository.js';

export class SearchService {
  constructor(repo = searchRepository) {
    this.repo = repo;
  }

  /**
   * Grouped, navigable results for one search term.
   * @param {import('../tenancy/TenantContext.js').TenantContext} context
   * @param {string} q trimmed, validated term
   */
  async search(context, q) {
    const { projects, drawings, buildings, assets, assessments } = await this.repo.search(
      context,
      q
    );

    return {
      projects: projects.map((p) => ({
        id: p.id,
        title: p.name,
        subtitle: titleCase(p.status),
        to: `/projects/${p.id}`,
      })),
      drawings: drawings.map((d) => ({
        id: d.id,
        title: d.name,
        subtitle: `${d.pageCount} ${d.pageCount === 1 ? 'page' : 'pages'}`,
        to: `/projects/${d.projectId}`,
      })),
      buildings: buildings.map((b) => ({
        id: b.id,
        title: b.name,
        subtitle: [b.code, b.city].filter(Boolean).join(' · ') || null,
        to: `/buildings/${b.id}`,
      })),
      assets: assets.map((a) => ({
        id: a.id,
        title: a.name,
        subtitle:
          [a.manufacturerRef?.name || a.manufacturer, titleCase(a.status)].filter(Boolean).join(' · ') || null,
        to: `/assets/${a.id}`,
      })),
      assessments: assessments.map((a) => ({
        id: a.id,
        title: a.title,
        subtitle: [a.assessmentYear, titleCase(a.status)].filter(Boolean).join(' · ') || null,
        to: `/assessments/${a.id}`,
      })),
    };
  }
}

// "NEEDS_REPAIR" → "Needs repair" (enum → friendly label for the result subtitle).
function titleCase(value) {
  if (!value) return null;
  const s = String(value).replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const searchService = new SearchService();
export default searchService;

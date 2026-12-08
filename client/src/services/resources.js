// ASC 3D Takeoff — resource API clients.
//
// Thin wrappers over the tenant-scoped backend modules, all going through httpClient so
// they carry the bearer access token and participate in silent refresh. Every list
// endpoint returns `{ data: [...], pagination: { page, pageSize, total, totalPages } }`;
// single reads return `{ data: {...} }`.
//
// These map 1:1 to the deployed routers (see server/src/routes/*):
//   /buildings  /assets  /assessments  /reserve-funds
// No new backend behavior — read-only usage of existing endpoints.

import { httpClient, getAccessToken } from './httpClient';

function list(path) {
  return async (params = {}) => {
    const { data } = await httpClient.get(path, { params });
    return data; // { data, pagination }
  };
}

function getOne(path) {
  return async (id, params = {}) => {
    const { data } = await httpClient.get(`${path}/${id}`, { params });
    return data.data;
  };
}

function create(path) {
  return async (body) => {
    const { data } = await httpClient.post(path, body);
    return data.data;
  };
}

function update(path) {
  return async (id, body) => {
    const { data } = await httpClient.put(`${path}/${id}`, body);
    return data.data;
  };
}

function remove(path) {
  return async (id) => {
    await httpClient.delete(`${path}/${id}`);
  };
}

// Company Management — SUPER_ADMIN only (server module: /api/companies). `list()` returns a
// flat array (no ?page) for the tenant/company pickers; `listPaged()` returns the standard
// { data, pagination } envelope for the management table. Both hit the same endpoint.
export const companiesApi = {
  async list() {
    const { data } = await httpClient.get('/companies');
    return data.data ?? [];
  },
  async listPaged(params = {}) {
    const { data } = await httpClient.get('/companies', { params: { page: 1, ...params } });
    return data; // { data, pagination }
  },
  async get(id) {
    const { data } = await httpClient.get(`/companies/${id}`);
    return data.data;
  },
  async create(body) {
    const { data } = await httpClient.post('/companies', body);
    return data.data;
  },
  async update(id, body) {
    const { data } = await httpClient.put(`/companies/${id}`, body);
    return data.data;
  },
  async setStatus(id, status) {
    const { data } = await httpClient.patch(`/companies/${id}/status`, { status });
    return data.data;
  },
  async remove(id) {
    await httpClient.delete(`/companies/${id}`);
  },
};

// Projects are the parent object of the workflow — every drawing, room, measurement,
// export, building and asset rolls up to a Project (server module: /api/projects).
export const projectsApi = {
  list: list('/projects'),
  get: getOne('/projects'),
  create: create('/projects'),
  update: update('/projects'),
  remove: remove('/projects'),

  // Recent Activity timeline — a chronological (newest-first) list of derived events for
  // one project: { id, type, title, description, timestamp }. Read-only.
  async activity(id) {
    const { data } = await httpClient.get(`/projects/${id}/activity`);
    return data.data ?? [];
  },

  // Resolve which company owns a project → { id, name, companyId } (P1 cross-company open).
  // For a SUPER_ADMIN this works regardless of the currently-selected company, so the client
  // can adopt the owning company before loading the takeoff.
  async resolveTenant(id) {
    const { data } = await httpClient.get(`/projects/${id}/tenant`);
    return data.data;
  },
};

// User Management (Settings → User Management, server module: /api/users). SUPER_ADMIN
// manages every company's users; COMPANY_ADMIN manages their own company's; INSPECTOR is
// read-only. list() returns the standard { data, pagination } envelope.
export const usersApi = {
  list: list('/users'),
  get: getOne('/users'),
  remove: remove('/users'),

  // create() may return a one-time { temporaryPassword } or { invited: true } alongside the
  // user, so it returns the FULL response body (not just data.data like the generic factory).
  async create(body) {
    const { data } = await httpClient.post('/users', body);
    return data; // { data: user, temporaryPassword? , invited? }
  },
  async update(id, body) {
    const { data } = await httpClient.put(`/users/${id}`, body);
    return data.data;
  },

  // PATCH status (activate / deactivate).
  async setStatus(id, isActive) {
    const { data } = await httpClient.patch(`/users/${id}/status`, { isActive });
    return data.data;
  },

  // Reset a user's password. mode 'temporary' → { temporaryPassword }, 'manual' (with a
  // password) → { updated }, 'link' → { sent }.
  async resetPassword(id, mode = 'temporary', password = null) {
    const body = mode === 'manual' ? { mode, password } : { mode };
    const { data } = await httpClient.post(`/users/${id}/reset-password`, body);
    return data;
  },
};

// Global Search — one tenant-scoped call returns grouped, navigable results across
// projects / drawings / buildings / assets / assessments. Each item: { id, title,
// subtitle, to } where `to` is a client-side route path.
export const searchApi = {
  async query(q, config = {}) {
    const { data } = await httpClient.get('/search', { params: { q }, ...config });
    return data.data ?? {};
  },
};

// Build a URL for a tenant-scoped takeoff image. The file route accepts the access token
// via ?token= so the browser can load it through <img src> (which can't send headers).
export function takeoffFileUrl(key) {
  if (!key) return null;
  const token = getAccessToken();
  return `/api/files/${key}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}

// 3D Takeoff persistence — the full takeoff document for a project plus per-section saves.
export const takeoffApi = {
  // Per-drawing isolation: pass a drawingId to scope pages/rooms/materials/scene to one
  // drawing. Omit it to let the server resolve the project's first drawing. The response
  // always includes the full `drawings` list plus the resolved `activeDrawingId`.
  async get(projectId, drawingId = null) {
    const { data } = await httpClient.get(`/projects/${projectId}/takeoff`, {
      params: drawingId ? { drawingId } : {},
    });
    return data.data; // { drawings, activeDrawingId, pages, rooms, materials, scene }
  },
  async createDrawing(projectId, body) {
    const { data } = await httpClient.post(`/projects/${projectId}/drawings`, body);
    return data.data;
  },
  async addPage(projectId, drawingId, body) {
    const { data } = await httpClient.post(
      `/projects/${projectId}/drawings/${drawingId}/pages`,
      body
    );
    return data.data;
  },
  async updateDrawing(projectId, drawingId, body) {
    const { data } = await httpClient.put(
      `/projects/${projectId}/drawings/${drawingId}`,
      body
    );
    return data.data;
  },
  /**
   * Re-extract a drawing's vector line work from its original PDF.
   *
   * The parse happens here, in the browser (pdf.js), so `body.pages` carries the RESULT. This is
   * the repair path for a drawing uploaded before the platform kept its source — the one that
   * otherwise reports "no vector line work available" forever.
   */
  async reextractVectors(projectId, drawingId, body) {
    const { data } = await httpClient.post(
      `/projects/${projectId}/drawings/${drawingId}/vectors`,
      body
    );
    return data.data; // { updated: [...], skipped: [...] }
  },
  async deleteDrawing(projectId, drawingId) {
    await httpClient.delete(`/projects/${projectId}/drawings/${drawingId}`);
  },
  async saveRooms(projectId, drawingId, rooms) {
    const { data } = await httpClient.put(`/projects/${projectId}/rooms`, { drawingId, rooms });
    return data.data;
  },
  async savePages(projectId, pages) {
    const { data } = await httpClient.put(`/projects/${projectId}/pages`, { pages });
    return data.data;
  },
  async saveMaterials(projectId, drawingId, materials) {
    const { data } = await httpClient.put(`/projects/${projectId}/materials`, {
      drawingId,
      materials,
    });
    return data.data;
  },
  async saveScene(projectId, drawingId, scene) {
    const { data } = await httpClient.put(`/projects/${projectId}/scene`, { drawingId, ...scene });
    return data.data;
  },
};

export const buildingsApi = {
  list: list('/buildings'),
  get: getOne('/buildings'),
  create: create('/buildings'),
  update: update('/buildings'),
  remove: remove('/buildings'),
};

export const assetsApi = {
  list: list('/assets'),
  get: getOne('/assets'),
  create: create('/assets'),
  update: update('/assets'),
  remove: remove('/assets'),

  // Read-only Asset Category lookup → flat array (no pagination).
  async categories() {
    const { data } = await httpClient.get('/assets/categories');
    return data.data ?? [];
  },

  // Asset Lifecycle Events (sub-resource of one asset).
  async listEvents(assetId, params = {}) {
    const { data } = await httpClient.get(`/assets/${assetId}/events`, { params });
    return data.data ?? [];
  },
  async recordEvent(assetId, body) {
    const { data } = await httpClient.post(`/assets/${assetId}/events`, body);
    return data.data;
  },
};

// Configurable asset lookups (Settings). kind ∈ categories|types|conditions|manufacturers.
// Each returns/accepts a flat array of { id, name, code?, ..., isGlobal }.
export const assetLookupsApi = {
  // `parentId` scopes a hierarchical lookup (e.g. building-element-subtypes to their parent
  // building element type).
  async list(kind, parentId = null) {
    const { data } = await httpClient.get(`/asset-lookups/${kind}`, {
      params: parentId ? { parentId } : {},
    });
    return data.data ?? [];
  },
  async create(kind, body) {
    const { data } = await httpClient.post(`/asset-lookups/${kind}`, body);
    return data.data;
  },
  async update(kind, id, body) {
    const { data } = await httpClient.put(`/asset-lookups/${kind}/${id}`, body);
    return data.data;
  },
  async remove(kind, id) {
    await httpClient.delete(`/asset-lookups/${kind}/${id}`);
  },
};

export const assessmentsApi = {
  list: list('/assessments'),
  get: getOne('/assessments'),
  create: create('/assessments'),
  update: update('/assessments'),
  remove: remove('/assessments'),

  // Long-term historical comparison across a building's assessment years.
  async comparison(params = {}) {
    const { data } = await httpClient.get('/assessments/comparison', { params });
    return data.data;
  },

  // Assessment Reports (sub-resource): list / create / update (Draft → Final → Archived).
  async listReports(assessmentId, params = {}) {
    const { data } = await httpClient.get(`/assessments/${assessmentId}/reports`, { params });
    return data.data ?? [];
  },
  async createReport(assessmentId, body) {
    const { data } = await httpClient.post(`/assessments/${assessmentId}/reports`, body);
    return data.data;
  },
  async updateReport(assessmentId, reportId, body) {
    const { data } = await httpClient.put(
      `/assessments/${assessmentId}/reports/${reportId}`,
      body
    );
    return data.data;
  },

  // Measurements (sub-resource): list / create + an area/volume/dimension roll-up.
  async listMeasurements(assessmentId, params = {}) {
    const { data } = await httpClient.get(`/assessments/${assessmentId}/measurements`, { params });
    return data.data ?? [];
  },
  async createMeasurement(assessmentId, body) {
    const { data } = await httpClient.post(`/assessments/${assessmentId}/measurements`, body);
    return data.data;
  },
  async measurementSummary(assessmentId) {
    const { data } = await httpClient.get(`/assessments/${assessmentId}/measurements/summary`);
    return data.data;
  },
};

export const reserveFundsApi = {
  list: list('/reserve-funds'),
  get: getOne('/reserve-funds'),
  create: create('/reserve-funds'),
  update: update('/reserve-funds'),
  remove: remove('/reserve-funds'),

  // Year-by-year funding projection: { years, summary, recommendedAnnualContribution, ... }.
  async forecast(planId, params = {}) {
    const { data } = await httpClient.get(`/reserve-funds/${planId}/forecast`, { params });
    return data.data;
  },

  // Generate replacement-forecast line items from the building's assets.
  async generate(planId, body = {}) {
    const { data } = await httpClient.post(`/reserve-funds/${planId}/generate`, body);
    return data.data;
  },

  // Reserve fund line items (per-year expense / contribution).
  async listItems(planId, params = {}) {
    const { data } = await httpClient.get(`/reserve-funds/${planId}/items`, { params });
    return data.data ?? [];
  },
  async createItem(planId, body) {
    const { data } = await httpClient.post(`/reserve-funds/${planId}/items`, body);
    return data.data;
  },
  async updateItem(planId, itemId, body) {
    const { data } = await httpClient.put(`/reserve-funds/${planId}/items/${itemId}`, body);
    return data.data;
  },
  async removeItem(planId, itemId) {
    await httpClient.delete(`/reserve-funds/${planId}/items/${itemId}`);
  },

  // Import an existing Reserve Fund / Capital Asset spreadsheet (xlsx/csv, as a base64 data URL).
  // The server parses it dynamically, analyses it, and returns the updated plan.
  async importSpreadsheet(planId, body) {
    const { data } = await httpClient.post(`/reserve-funds/${planId}/import`, body);
    return data.data;
  },
  // Re-run the analysis on already-imported data (e.g. after connecting an AI provider).
  async analyzeImport(planId) {
    const { data } = await httpClient.post(`/reserve-funds/${planId}/analyze-import`, {});
    return data.data;
  },
};

// Dashboard aggregates. The backend has no dedicated stats endpoint, so we derive
// headline counts from each list endpoint's `pagination.total` (pageSize=1 keeps the
// payload tiny) and pull a few recent records for the activity panels.
export const dashboardApi = {
  async summary() {
    const [projects, assets, assessments, reserveFunds] = await Promise.all([
      projectsApi.list({ pageSize: 1 }),
      assetsApi.list({ pageSize: 1 }),
      assessmentsApi.list({ pageSize: 1 }),
      reserveFundsApi.list({ pageSize: 1 }),
    ]);
    return {
      projects: projects.pagination?.total ?? 0,
      assets: assets.pagination?.total ?? 0,
      assessments: assessments.pagination?.total ?? 0,
      reserveFunds: reserveFunds.pagination?.total ?? 0,
    };
  },

  async recent() {
    const [projects, assessments] = await Promise.all([
      projectsApi.list({ pageSize: 5 }),
      assessmentsApi.list({ pageSize: 5 }),
    ]);
    return {
      projects: projects.data ?? [],
      assessments: assessments.data ?? [],
    };
  },
};

# Frontend Route Map & Navigation Audit

_ASC 3D Takeoff — client (`client/src`). Last updated for the navigation / application-shell
integration pass._

The SPA uses **react-router-dom v6** (`BrowserRouter` in `main.jsx`, route tree in `App.jsx`).
Two layout contexts:

- **AppShell** (`components/layout/AppShell.jsx`) — persistent sidebar + top bar +
  breadcrumbs, used by all management pages.
- **TakeoffApp** (`components/TakeoffApp.jsx`) — the original full-screen 3D measurement
  tool (Landing → ProjectWorkspace), rendered outside the shell with its own `TopNav` chrome.

All application routes sit behind `RequireAuth` (redirects to `/login`, preserving the
intended destination). `/settings` additionally sits behind `RequireRole(['COMPANY_ADMIN'])`.

## Route table

| Route | Page | Layout | Guard | Backend integration | Status |
|-------|------|--------|-------|---------------------|--------|
| `/login` | `Login` | none (standalone) | redirects to `/` if already authed | `POST /auth/login`, `POST /auth/refresh` | ✅ Complete |
| `/` (index) | `Dashboard` | AppShell | RequireAuth | `GET /buildings`, `/assets`, `/assessments`, `/reserve-funds` (counts via `pagination.total` + recent records) | ✅ Complete — live data |
| `/buildings` | `Buildings` | AppShell | RequireAuth | `GET /buildings` (search + pagination) + `DELETE /buildings/:id` | ✅ Complete — live data + CRUD |
| `/buildings/new` | `BuildingForm` | AppShell | RequireAuth + RequireRole(COMPANY_ADMIN, INSPECTOR) | `POST /buildings` | ✅ Complete |
| `/buildings/:id` | `BuildingDetails` | AppShell | RequireAuth | `GET /buildings/:id`, `DELETE /buildings/:id` | ✅ Complete |
| `/buildings/:id/edit` | `BuildingForm` | AppShell | RequireAuth + RequireRole(COMPANY_ADMIN, INSPECTOR) | `GET` + `PUT /buildings/:id` | ✅ Complete |
| `/assets` | `Assets` | AppShell | RequireAuth | `GET /assets` (search + pagination) | ✅ Complete — live data |
| `/assessments` | `Assessments` | AppShell | RequireAuth | `GET /assessments` (search + pagination) | ✅ Complete — live data |
| `/reserve-funds` | `ReserveFunds` | AppShell | RequireAuth | `GET /reserve-funds` (search + pagination) | ✅ Complete — live data |
| `/takeoff` | `TakeoffApp` (Landing → ProjectWorkspace) | own | RequireAuth | `POST /api/*` AI endpoints (existing) | ✅ Working (pre-existing tool, preserved) |
| `/reports` | `Reports` | AppShell | RequireAuth | none — see note | ⏳ Pending (no flat API) |
| `/settings` | `Settings` | AppShell | RequireAuth + RequireRole(COMPANY_ADMIN) | reads auth profile only | ⏳ Pending (no settings API) |
| `/unauthorized` | `Unauthorized` | AppShell | RequireAuth | n/a | ✅ Complete |
| `*` | `NotFound` | AppShell | RequireAuth | n/a | ✅ Complete |

## Completed routes (working navigation + live data where available)

- `/login`, `/` (Dashboard), `/buildings`, `/assets`, `/assessments`, `/reserve-funds`,
  `/takeoff`, `/unauthorized`, `*` (NotFound).

## Pending routes (intentionally not connected — no backend, per "use existing APIs only")

- **`/reports`** — the API exposes reports only nested under an assessment
  (`GET /assessments/:id/reports`); there is no company-wide reports list endpoint. The page
  explains this and links to Assessments. Connecting it would need a new aggregation endpoint.
- **`/settings`** — no company/workspace settings API exists. The page is role-gated
  (COMPANY_ADMIN) and shows the signed-in user's real profile; workspace config is reserved.

## Navigation surfaces audited

- **Sidebar** (`components/layout/Sidebar.jsx`) — `NavLink`s from the shared
  `router/navigation.js` config, with active styling; role-restricted items hidden when the
  user lacks the role (Settings).
- **Top bar** (in `AppShell`) — mobile menu trigger, breadcrumbs, user menu (logout).
- **Breadcrumbs** (`components/layout/Breadcrumbs.jsx`) — derived from the path via
  `SEGMENT_LABELS`.
- **TopNav** (`components/layout/TopNav.jsx`, takeoff/landing) — previously placeholder
  buttons; now `NavLink`s into the shell + brand link to `/`.
- **Mobile drawer** (in `AppShell`) — slide-over mirroring the sidebar.

## Backend ↔ frontend integration summary

| Frontend module | Endpoint(s) | Notes |
|-----------------|-------------|-------|
| `services/httpClient.js` | `/auth/refresh` | Bearer + silent-refresh axios instance |
| `services/resources.js` → `buildingsApi` | `GET /buildings` | list + get |
| `services/resources.js` → `assetsApi` | `GET /assets` | list + get |
| `services/resources.js` → `assessmentsApi` | `GET /assessments` | list + get |
| `services/resources.js` → `reserveFundsApi` | `GET /reserve-funds` | list + get |
| `services/resources.js` → `dashboardApi` | all four list endpoints | counts + recent |

Dev proxying (`vite.config.js`): `/api`, `/auth`, `/buildings`, `/assets`, `/assessments`,
`/reserve-funds` → API at `http://localhost:3001`.

## Known follow-ups (out of scope here)

- Building Management CRUD is now **complete** (list/detail/create/edit/delete) — see
  `docs/BUILDING_MANAGEMENT_FRONTEND.md`. Asset/Assessment CRUD remain (detail routes +
  forms); write endpoints exist, role-gated COMPANY_ADMIN/INSPECTOR.
- The marketing **Landing** (`components/Landing.jsx`) still shows a clearly-labelled
  "sample data" project preview table; it is the takeoff entry/marketing screen, kept
  intentionally. Real portfolio data now lives on the Dashboard.

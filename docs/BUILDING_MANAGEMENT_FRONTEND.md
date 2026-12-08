# Building Management — Frontend

Frontend workflow for the deployed Building Management backend module
(`server/src/routes/building.routes.js`). Read-only views are open to any authenticated
tenant user; mutations are gated to match the backend `requireRole` rules.

## Pages & routes

| Route | Page | Access | Purpose |
|-------|------|--------|---------|
| `/buildings` | `pages/Buildings.jsx` | any user (actions for elevated roles) | List with search + pagination; New / Edit / Delete affordances |
| `/buildings/:id` | `pages/BuildingDetails.jsx` | any user | Full record; Edit/Delete actions by role |
| `/buildings/new` | `pages/BuildingForm.jsx` | COMPANY_ADMIN \| INSPECTOR | Create workflow |
| `/buildings/:id/edit` | `pages/BuildingForm.jsx` | COMPANY_ADMIN \| INSPECTOR | Edit workflow |

Create/Edit routes are wrapped in `RequireRole(['COMPANY_ADMIN','INSPECTOR'])`; deep-links
by an unauthorized user redirect to `/unauthorized`. The Delete control is shown only to
COMPANY_ADMIN (SUPER_ADMIN passes all gates via `utils/user.hasRole`).

## API integrations

All calls go through `services/resources.js → buildingsApi`, which uses the auth
`httpClient` (bearer token + silent refresh). Backend responses: list →
`{ data, pagination }`; single → `{ data }`; create → `201 { data }`; update →
`200 { data }`; delete → `204`.

| UI action | Method | Endpoint | Notes |
|-----------|--------|----------|-------|
| List / search / paginate | GET | `/buildings?page&pageSize&search` | `search` matches name or code |
| View details | GET | `/buildings/:id` | 404 → "Unable to load building" |
| Create | POST | `/buildings` | role-gated; `201` returns created record → redirect to detail |
| Update | PUT | `/buildings/:id` | role-gated; partial body accepted, full known-field payload sent |
| Delete | DELETE | `/buildings/:id` | role-gated; soft delete; toast + return to list |

## Validation — mirrors `validators/building.dto.js`

Client rules live in `utils/buildingForm.js` (`validateBuildingForm`) and are kept in sync
with the Zod DTO so users get instant feedback matching what the API accepts:

- **name** — required, ≤255
- **code** — ≤64, unique per company (server returns a conflict if taken → surfaced on the field/form)
- **status** — `ACTIVE | INACTIVE | DECOMMISSIONED` (default `ACTIVE`)
- **addressLine1/2** ≤255, **city/region** ≤120, **postalCode** ≤20, **country** 2-letter ISO (upper-cased)
- **yearBuilt** — integer 1800 … current year + 5
- **storeys** — integer 1 … 300
- **grossFloorAreaSqm** — number > 0, ≤ 100,000,000

Payload rules (`buildingToPayload`): only known DTO keys are sent (backend uses
`.strict()`); blank text → `null`; blank numeric → `null` (never `""`, which the backend
would coerce to `0`); `country` upper-cased. Server-side `ValidationError` details
(`[{ path, message }]`) are mapped back onto the matching fields by `mapServerErrors`.

## States & feedback

- **Loading** — `LoadingState` on list/detail/edit fetches; spinner + disabled submit while saving/deleting.
- **Error** — `ErrorState` (with retry) for failed loads; inline form-level alert + per-field errors on save; toast on failure.
- **Success** — `ToastContext` toasts ("Building created/updated/deleted"); create/edit redirect to the detail page; delete returns to the list and refreshes.
- **Empty** — `EmptyState` with a role-aware "New Building" call-to-action.

## Navigation & dashboard integration

- Sidebar **Buildings** entry (existing) → list.
- Dashboard **Buildings** metric card → list; **Recent Buildings** rows now link to
  `/buildings/:id`.
- Building name in the list links to the detail page; Breadcrumbs reflect the path
  (`Home / Buildings / #<id>`).

## Reusable infrastructure added (usable by Asset/Assessment modules)

- `context/ToastContext.jsx` — `useToast()` success/error/info.
- `components/ui/ConfirmDialog.jsx` — destructive-action confirmation with busy state.
- `components/ui/Field.jsx` — `Field` + `TextInput` + `SelectInput` form primitives.
- `services/resources.js` — generic `create/update/remove` factories (already applied to
  `buildingsApi`; `assetsApi`/`assessmentsApi`/`reserveFundsApi` currently expose
  `list`/`get` only).
- `utils/*Form.js` pattern — DTO-mirrored validate + payload + server-error mapping.

## Remaining work — Asset & Assessment modules

The same pattern now needs to be repeated for the other modules. Backend endpoints already
exist (see route files); only frontend CRUD is outstanding.

### Assets (`/assets`, `server/src/routes/asset.routes.js`)
- Add `create/update/remove` to `assetsApi` (factories already available).
- `AssetDetails` (`/assets/:id`) + `AssetForm` (create/edit), gated COMPANY_ADMIN | INSPECTOR; delete COMPANY_ADMIN.
- Form must mirror `validators/asset.dto.js`: requires **buildingId** + **categoryId**
  (both UUIDs) — needs a building picker (from `buildingsApi.list`) and an asset-category
  source. **Gap:** there is no category list endpoint exposed yet; category selection needs
  a backend lookup or a known set before the Asset create form is fully usable.
- Status `ACTIVE | NEEDS_REPAIR | NEEDS_REPLACEMENT | REPLACED | DECOMMISSIONED`,
  priority `LOW | MEDIUM | HIGH | CRITICAL`, condition 1–5, financial + lifecycle fields.
- Lifecycle events sub-resource: `GET/POST /assets/:id/events`.

### Assessments (`/assessments`, `server/src/routes/assessment.routes.js`)
- Add `create/update/remove` to `assessmentsApi`.
- `AssessmentDetails` + `AssessmentForm`, same role gates.
- Mirror `validators/assessment.dto.js`: **buildingId**, assessmentYear, title,
  `assessmentType`, status `DRAFT | IN_PROGRESS | COMPLETED | ARCHIVED`, dates, condition.
- Sub-resources: reports (`/:id/reports`, Draft→Final→Archived), measurements
  (`/:id/measurements` + `/summary`), and the `/comparison` view. The `/reports` top-level
  page stays pending until these detail views land (reports are per-assessment).

Both should reuse `ToastContext`, `ConfirmDialog`, `Field`, `ListView`, `useListController`
and the DTO-mirrored form-util pattern established here.

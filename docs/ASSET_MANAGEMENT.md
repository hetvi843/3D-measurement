# Asset Management Module

ASC 3D Takeoff — Asset Management

> Status: **source code only.** No migrations, DB execution, or deployment. Builds on the
> Authentication (`docs/AUTHENTICATION_ARCHITECTURE.md`), Multi-Tenancy
> (`docs/MULTITENANCY_IMPLEMENTATION.md`) and Building (`docs/BUILDING_MODULE.md`)
> foundations — every operation is **company-scoped, building-scoped and tenant-isolated**.

## What is an Asset?

An asset is a long-lived building component tracked for condition and replacement planning,
for example:

> Boilers · Roofs · Doors · Security Systems · Elevators · HVAC Systems · Electrical
> Systems · Parking Structures · Exterior Coatings · Common Area Assets

Every asset lives under exactly one **Building** (which lives under a **Company**) and is
classified by an **Asset Category** (a global lookup row, or a tenant-owned category).

## Layers

```
routes/asset.routes.js          authenticate → resolveTenant → validate → requireRole → controller
assets/asset.controller.js      HTTP/JSON shaping only (req.tenant + validated DTO)
services/AssetService.js        business rules (building/category ownership, RUL, lifecycle denormalization)
repositories/AssetRepository.js tenant-scoped persistence (scopedTransaction → RLS + companyId)
validators/asset.dto.js         Zod schemas (5 field groups) + lifecycle-event schemas
```

Mounted at `/assets` via `mountAssets(app)` in `server.js`.

## Endpoints

All require a Bearer access token; the router applies `authenticate` + `resolveTenant` to
every route. SUPER_ADMIN passes every role gate. Errors use the shared envelope
`{ error: { code, message, details? } }`.

| Method & path | Role | Body / Query | Success |
| --- | --- | --- | --- |
| `GET /assets` | any tenant user | query: `buildingId`, `categoryId`, `status`, `priority`, `search`, `includeDeleted`, `page`, `pageSize` | `200` `{ data: [...], pagination }` |
| `GET /assets/:id` | any tenant user | — | `200` `{ data }` (404 if absent/foreign) |
| `POST /assets` | COMPANY_ADMIN, INSPECTOR | create DTO | `201` `{ data }` + `Location` |
| `PUT /assets/:id` | COMPANY_ADMIN, INSPECTOR | partial DTO | `200` `{ data }` |
| `DELETE /assets/:id` | COMPANY_ADMIN | — | `204` (soft delete) |
| `GET /assets/:id/events` | any tenant user | query: `type` | `200` `{ data: [...] }` |
| `POST /assets/:id/events` | COMPANY_ADMIN, INSPECTOR | event DTO | `201` `{ data }` |

## Supported fields (5 groups)

The request body is flat but composed from five logical groups in `asset.dto.js`:

1. **Classification** — `buildingId` (required, must be in the tenant), `categoryId`
   (required, tenant-owned or global), `name` (required), `status`
   (`ACTIVE` | `NEEDS_REPAIR` | `NEEDS_REPLACEMENT` | `REPLACED` | `DECOMMISSIONED`,
   default `ACTIVE`), `priority` (`LOW` | `MEDIUM` | `HIGH` | `CRITICAL`, default `MEDIUM`).
2. **Identification** — `manufacturer`, `modelNumber`, `serialNumber`, `location`.
3. **Lifecycle & Condition** — `installDate` (Installation Date), `expectedLifeYears`
   (Expected Lifespan), `conditionRating` (1–5).
4. **Financial** — `replacementCost` (→ `Decimal(14,2)`, returned as a number).
5. **Notes & Metadata** — `notes`, `metadata` (free-form JSON object).

### Requirement → field mapping

| Requirement | API field | Notes |
| --- | --- | --- |
| Asset Category | `categoryId` (+ `category` in responses) | global lookup or tenant-owned |
| Asset Priority | `priority` | `LOW` / `MEDIUM` / `HIGH` / `CRITICAL` |
| Installation Date | `installDate` | ISO date |
| Manufacturer | `manufacturer` | |
| Model Number | `modelNumber` | |
| Serial Number | `serialNumber` | |
| Expected Lifespan | `expectedLifeYears` | integer years |
| Remaining Useful Life | `remainingUsefulLifeYears` | **derived, read-only** (see below) |
| Condition Rating | `conditionRating` | 1 (worst) – 5 (best) |
| Replacement Cost | `replacementCost` | money, ≥ 0 |
| Notes | `notes` | persisted to the `description` column |

> **Schema note.** The Prisma `Asset` model is not migrated in this phase, so the API maps
> onto existing columns: `notes` ⇄ `description`, and `remainingUsefulLifeYears` is computed
> rather than stored. No schema change is required to run this module.

### Remaining Useful Life (derived)

Computed in `AssetService.remainingUsefulLifeYears`:

- `null` when `expectedLifeYears` is unknown;
- the full `expectedLifeYears` when the asset is not yet installed (`installDate` is null);
- otherwise `expectedLifeYears − yearsElapsedSince(installDate)`, floored at `0`, rounded to
  one decimal place.

## Asset Lifecycle Events

An append-only history captures what happened to an asset over time. The API uses
business-friendly verbs which map onto the Prisma `LifecycleEventType` enum:

| API `type` | DB enum | Effect on the asset (denormalized "latest state") |
| --- | --- | --- |
| `INSTALLED` | `INSTALL` | sets `installDate` (= eventDate), `status = ACTIVE` |
| `INSPECTED` | `INSPECT` | sets `lastInspectedAt` (= eventDate) |
| `REPAIRED` | `REPAIR` | `status = ACTIVE` |
| `REPLACED` | `REPLACE` | `status = REPLACED` |
| `RETIRED` | `DECOMMISSION` | `status = DECOMMISSIONED` |

Any event may also carry an updated `conditionRating`, which is copied onto the asset.

**Event DTO** (`POST /assets/:id/events`):

| Field | Required | Notes |
| --- | --- | --- |
| `type` | yes | one of the API verbs above |
| `eventDate` | no | ISO date; defaults to now |
| `cost` | no | money, ≥ 0 (→ `Decimal(14,2)`) |
| `conditionRating` | no | 1–5; also updates the asset |
| `assessmentId` | no | must reference an assessment in the same tenant |
| `notes` | no | free text |

`performedById` is taken from the authenticated principal (`req.tenant.userId`) — never the
request body — so the audit trail cannot be spoofed. The event and the derived asset patch
are written in a **single transaction** (atomic).

## Isolation & integrity notes

- **Three-way scoping.** Every query runs through `scopedTransaction`, so `companyId` is
  injected by `tenantClient` *and* re-enforced by PostgreSQL RLS. `companyId` is never
  written in query bodies; creates stamp the caller's `companyId`, overriding any payload
  value. A foreign `:id` returns `404`, never another tenant's row.
- **Building scoping.** `buildingId` is validated against the tenant's own buildings
  (`400 INVALID_BUILDING`); an asset can never be attached to another tenant's building.
  In list/queries `buildingId` only *narrows* results — isolation never depends on it.
- **Category scoping.** `categoryId` must resolve to a tenant-owned category **or** a global
  lookup category (`asset_categories.companyId IS NULL`); otherwise `400 INVALID_ASSET_CATEGORY`.
- **Assessment link.** A lifecycle event's optional `assessmentId` is validated in-tenant
  (`400 INVALID_ASSESSMENT`).
- **Soft delete.** `DELETE` sets `deletedAt`; list excludes soft-deleted rows unless
  `includeDeleted=true`. Lifecycle history is append-only (never deleted).

## Error codes

| Code | Status | When |
| --- | --- | --- |
| `ASSET_NOT_FOUND` | 404 | asset absent or in another tenant |
| `INVALID_BUILDING` | 400 | `buildingId` not in the tenant |
| `INVALID_ASSET_CATEGORY` | 400 | `categoryId` neither tenant-owned nor global |
| `INVALID_ASSESSMENT` | 400 | event `assessmentId` not in the tenant |
| `VALIDATION_ERROR` | 400 | Zod schema failure (with field `details`) |

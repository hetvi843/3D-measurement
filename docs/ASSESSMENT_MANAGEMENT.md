# Assessment Management Module

ASC 3D Takeoff — Assessment Management

> Status: **source code only.** No migrations, DB execution, or deployment. Builds on the
> Authentication (`docs/AUTHENTICATION_ARCHITECTURE.md`), Multi-Tenancy
> (`docs/MULTITENANCY_IMPLEMENTATION.md`), Building (`docs/BUILDING_MODULE.md`) and Asset
> (`docs/ASSET_MANAGEMENT.md`) foundations — every operation is **company-scoped,
> building-scoped and tenant-isolated**.

## What is an Assessment?

A **Building** has many assessments over its lifetime, one (or more) per study year:

```
Royal Oak Tower
├── Assessment 2026   (CONDITION_ASSESSMENT, COMPLETED, overallCondition 4)
├── Assessment 2029   (RESERVE_FUND_STUDY, COMPLETED, overallCondition 3)
└── Assessment 2032   (FULL_ASSESSMENT, IN_PROGRESS)
```

Each assessment records the building condition, asset condition, interior/exterior
measurements, findings, recommendations, and produces reports. Identity within a building
is the `(buildingId, assessmentYear, title)` triple (unique per tenant).

## Layers

```
routes/assessment.routes.js          authenticate → resolveTenant → validate → requireRole → controller
assessments/assessment.controller.js HTTP/JSON shaping only (req.tenant + validated DTO)
services/AssessmentService.js        business rules (building/inspector ownership, year/title
                                     derivation, uniqueness, report status mapping, summaries)
repositories/AssessmentRepository.js tenant-scoped persistence (scopedTransaction → RLS + companyId)
validators/assessment.dto.js         Zod schemas (assessment + report + measurement)
```

Mounted at `/assessments` via `mountAssessments(app)` in `server.js`.

## Endpoints

All require a Bearer access token; the router applies `authenticate` + `resolveTenant` to
every route. SUPER_ADMIN passes every role gate. Errors use the shared envelope
`{ error: { code, message, details? } }`.

| Method & path | Role | Purpose |
| --- | --- | --- |
| `GET /assessments` | any tenant user | list / **history** (filter by building, year range, status, type, inspector) |
| `GET /assessments/comparison` | any tenant user | **long-term comparison** across a building's years |
| `GET /assessments/:id` | any tenant user | read one (404 if absent/foreign) |
| `POST /assessments` | COMPANY_ADMIN, INSPECTOR | create (`201` + `Location`) |
| `PUT /assessments/:id` | COMPANY_ADMIN, INSPECTOR | partial update |
| `DELETE /assessments/:id` | COMPANY_ADMIN | soft delete (`204`) |
| `GET /assessments/:id/reports` | any tenant user | list reports |
| `POST /assessments/:id/reports` | COMPANY_ADMIN, INSPECTOR | create report |
| `PUT /assessments/:id/reports/:reportId` | COMPANY_ADMIN, INSPECTOR | update report (Draft→Final→Archived) |
| `GET /assessments/:id/measurements` | any tenant user | list measurements |
| `GET /assessments/:id/measurements/summary` | any tenant user | **area / volume / dimension roll-up** |
| `POST /assessments/:id/measurements` | COMPANY_ADMIN, INSPECTOR | record a measurement |

> Route order: the literal `/comparison` path is registered **before** `/:id` so it is not
> captured as an id param.

## Assessment fields

The request body maps onto the `Assessment` model. Required: `buildingId`, plus either
`assessmentYear` or `assessmentDate` (the year is derived from the date when omitted).

| Requirement | API field | Column | Notes |
| --- | --- | --- | --- |
| Assessment Date | `assessmentDate` | `scheduledDate` | ISO date |
| — | `completedDate` | `completedDate` | optional |
| Inspector | `inspectorId` | `assignedToId` | FK to an active in-tenant User |
| Assessment Type | `assessmentType` | `assessmentType` | allow-list, default `CONDITION_ASSESSMENT` |
| Assessment Status | `status` | `status` | `DRAFT` / `IN_PROGRESS` / `COMPLETED` / `ARCHIVED` |
| Summary | `summary` | `summary` | |
| Findings | `findings` | `findings` | |
| Recommendations | `recommendations` | `recommendations` | |
| Overall Building Condition | `overallCondition` | `overallCondition` | integer 1 (poor) – 5 (excellent) |
| — | `assessmentYear` | `assessmentYear` | history key; derived from date when omitted |
| — | `title` | `title` | defaults to `Assessment {year}` when omitted |

`assessmentType` values: `CONDITION_ASSESSMENT`, `RESERVE_FUND_STUDY`, `ASSET_ASSESSMENT`,
`FULL_ASSESSMENT`, `ANNUAL_REVIEW`, `OTHER`. It is stored as a **String** (validated in the
app layer) so adding new types never needs a DB migration.

### ⚠ Pending migration (additive, not executed)

Four columns were added to `schema.prisma` for this module and one enum value to
`ReportStatus`. Per the project constraints **no migration was run** — the module is source
complete and requires a migration + `prisma generate` before runtime. Representative SQL
(the canonical migration should be produced with `prisma migrate dev` in the infra phase):

```sql
ALTER TABLE "assessments" ADD COLUMN "assessmentType"   TEXT;
ALTER TABLE "assessments" ADD COLUMN "findings"         TEXT;
ALTER TABLE "assessments" ADD COLUMN "recommendations"  TEXT;
ALTER TABLE "assessments" ADD COLUMN "overallCondition" INTEGER;

ALTER TYPE "ReportStatus" ADD VALUE 'ARCHIVED';
```

All four columns are nullable, so the change is backwards-compatible with existing rows. No
RLS policy change is needed (the columns live on the already-policied `assessments` table).

## Assessment Reports (Draft / Final / Archived)

Reports are the published outputs of an assessment (condition report, reserve-fund report,
etc.). The API exposes a 3-state lifecycle which maps onto the Prisma `ReportStatus` enum:

| API `status` | DB enum | Meaning |
| --- | --- | --- |
| `DRAFT` | `DRAFT` (and `GENERATED`) | work in progress |
| `FINAL` | `FINALIZED` | published; `generatedAt` is stamped on first finalization |
| `ARCHIVED` | `ARCHIVED` | superseded / retired |

`reportType` is one of `CONDITION`, `RESERVE_FUND`, `ASSET`, `FULL_ASSESSMENT`. Structured
content (findings, recommendations, reserve-fund implications, computed tables) lives in the
report `payload` (JSON); a generated PDF can be referenced by `storageKey`.

## Measurements (interior / exterior / dimensions / area / volume)

Measurements are recorded under an assessment and inherit its building. Each carries:

| Field | Notes |
| --- | --- |
| `scope` | `INTERIOR` or `EXTERIOR` |
| `type` | free text, e.g. `wall_area`, `roof_area`, `floor_area`, `perimeter`, `height`, `building_volume` |
| `value` | number (→ `Decimal(14,3)`) |
| `unit` | from a validated allow-list (drives classification) |
| `floorId` | optional; must belong to the assessment's building |
| `geometry` | optional JSON (points/polygons captured from a blueprint) |
| `notes` | optional |

The **summary** endpoint (`GET /assessments/:id/measurements/summary`) classifies each
measurement by unit and rolls totals up per scope — delivering **Building Dimensions**,
**Area Calculations** and **Volume Calculations**. Totals are kept **per unit** so values in
different units are never silently added:

```jsonc
{
  "assessmentId": "…",
  "totalMeasurements": 7,
  "byScope": {
    "EXTERIOR": { "count": 3, "area": { "sqm": 1240.5 }, "volume": {}, "dimension": { "m": 88.0 } },
    "INTERIOR": { "count": 4, "area": { "sqm": 910.0 }, "volume": { "m3": 2730.0 }, "dimension": {} }
  }
}
```

Unit classification: `area` = `sqm/m2/sqft/ft2/…`; `volume` = `m3/cum/ft3/cuft/l/gal`;
`dimension` = linear units `mm/cm/m/ft/in/…`.

## History & long-term comparison

- **History.** `GET /assessments?buildingId=…&yearFrom=2026&yearTo=2032` lists a building's
  assessments newest-year-first. `assessmentYear` + the unique triple keep each year's
  record distinct and queryable over time.
- **Comparison.** `GET /assessments/comparison?buildingId=…` returns a year-ordered
  `timeline` (status, type, `overallCondition`, inspector, per-year measurement roll-up) plus
  a compact `conditionTrend` array — enough to chart how a building's condition and recorded
  quantities evolve across 2026 → 2029 → 2032.

## Isolation & integrity notes

- **Three-way scoping.** Every query runs through `scopedTransaction`, so `companyId` is
  injected by `tenantClient` *and* re-enforced by PostgreSQL RLS. `companyId` is never
  written in query bodies; creates stamp the caller's `companyId`. A foreign `:id` returns
  `404`, never another tenant's row. Reports and measurements are additionally narrowed by
  `assessmentId`, but isolation never depends on that untrusted id.
- **Building scoping.** `buildingId` is validated against the tenant's own buildings
  (`400 INVALID_BUILDING`). `inspectorId` (`400 INVALID_INSPECTOR`) and `floorId`
  (`400 INVALID_FLOOR`) are likewise validated in-tenant.
- **Uniqueness.** `(buildingId, assessmentYear, title)` is checked in the service for a
  friendly `409 ASSESSMENT_DUPLICATE`, with the DB unique index as the backstop (P2002 → 409).
- **Soft delete.** `DELETE` sets `deletedAt`; lists exclude soft-deleted rows unless
  `includeDeleted=true`.
- **Audit.** `createdById` (assessment) and `generatedById` (report) / `capturedById`
  (measurement) are taken from the authenticated principal — never the request body.

## Error codes

| Code | Status | When |
| --- | --- | --- |
| `ASSESSMENT_NOT_FOUND` | 404 | assessment absent or in another tenant |
| `REPORT_NOT_FOUND` | 404 | report absent / not under this assessment |
| `ASSESSMENT_DUPLICATE` | 409 | `(buildingId, assessmentYear, title)` already exists |
| `INVALID_BUILDING` | 400 | `buildingId` not in the tenant |
| `INVALID_INSPECTOR` | 400 | `inspectorId` not an active in-tenant user |
| `INVALID_FLOOR` | 400 | `floorId` not in the assessment's building |
| `MISSING_ASSESSMENT_YEAR` | 400 | neither `assessmentYear` nor `assessmentDate` supplied |
| `VALIDATION_ERROR` | 400 | Zod schema failure (with field `details`) |
```

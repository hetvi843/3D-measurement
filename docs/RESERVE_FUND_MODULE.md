# Reserve Fund Planning Module

ASC 3D Takeoff — Reserve Fund Planning

> Status: **source code only.** No migrations, DB execution, or deployment. Builds on the
> Authentication, Multi-Tenancy, Building, Asset and Assessment foundations — every
> operation is **company-scoped, building-scoped and tenant-isolated**. This module uses the
> existing `ReserveFundPlan` / `ReserveFundItem` models **unchanged** (no schema migration).

## What is a Reserve Fund Plan?

Reserve fund studies are the client's core business. A **plan** is a long-horizon funding
model for one building: starting balance, contribution/interest assumptions, and a schedule
of future capital expenditures (mostly asset replacements). **Items** are the per-year line
entries (a replacement expense and/or a contribution). A plan can be **generated** from the
building's assets and **projected** year-by-year.

```
ReserveFundPlan "Royal Oak Tower — 30yr Study"  (planStartYear 2026, horizon 30)
├── Item 2035  Replacement: Roof        expense $260,954
├── Item 2041  Replacement: Boiler      expense $77,898
└── … (one item per asset replacement occurrence within the horizon)
```

## Layers

```
routes/reserveFund.routes.js          authenticate → resolveTenant → validate → requireRole → controller
reserveFunds/reserveFund.controller.js HTTP/JSON shaping only (req.tenant + validated DTO)
services/ReserveFundService.js        business rules (scoping, generation orchestration, mapping)
services/reserveFund.calc.js          PURE calculations (RUL, replacement year/cost, forecast)
repositories/ReserveFundRepository.js tenant-scoped persistence (scopedTransaction → RLS + companyId)
validators/reserveFund.dto.js         Zod schemas (plan + item + generate + forecast)
```

Mounted at `/reserve-funds` via `mountReserveFunds(app)` in `server.js`.

## Endpoints

All require a Bearer access token; the router applies `authenticate` + `resolveTenant` to
every route. SUPER_ADMIN passes every role gate. Errors use the shared envelope
`{ error: { code, message, details? } }`.

| Method & path | Role | Purpose |
| --- | --- | --- |
| `GET /reserve-funds` | any tenant user | list plans (filter: `buildingId`, `assessmentId`, `search`, `includeDeleted`, `page`, `pageSize`) |
| `GET /reserve-funds/:id` | any tenant user | read one plan **with its items** |
| `POST /reserve-funds` | COMPANY_ADMIN, INSPECTOR | create plan (`201` + `Location`) |
| `PUT /reserve-funds/:id` | COMPANY_ADMIN, INSPECTOR | partial update |
| `DELETE /reserve-funds/:id` | COMPANY_ADMIN | soft delete (`204`) |
| `GET /reserve-funds/:id/forecast` | any tenant user | **year-by-year funding projection** (`funding=as_entered\|level`) |
| `POST /reserve-funds/:id/generate` | COMPANY_ADMIN, INSPECTOR | **generate items from the building's assets** |
| `GET /reserve-funds/:id/items` | any tenant user | list items (filter: `assetId`, `year`, `yearFrom`, `yearTo`) |
| `POST /reserve-funds/:id/items` | COMPANY_ADMIN, INSPECTOR | create item |
| `PUT /reserve-funds/:id/items/:itemId` | COMPANY_ADMIN, INSPECTOR | update item |
| `DELETE /reserve-funds/:id/items/:itemId` | COMPANY_ADMIN, INSPECTOR | delete item (hard) |

## Plan fields

| Field | Notes |
| --- | --- |
| `buildingId` | required; the building this plan funds (must be in the tenant) |
| `assessmentId` | optional; the assessment that produced/refreshed the plan (must be in the same building) |
| `name` | required |
| `planStartYear` | base year of the projection (default current year) |
| `horizonYears` | length of the projection, 1–100 (default 30) |
| `openingBalance` | starting reserve balance (→ `Decimal(16,2)`) |
| `inflationRate` | fraction 0–1 (0.03 = 3%) applied to future replacement costs |
| `interestRate` | fraction 0–1; interest earned on the reserve balance each year |

### Item fields

| Field | Notes |
| --- | --- |
| `year` | must fall inside the plan window `[planStartYear, planStartYear + horizonYears − 1]` |
| `assetId` | optional; links the line to the asset driving the expense (must be in the plan's building) |
| `description` | optional |
| `expense` | capital expenditure in `year` (→ `Decimal(16,2)`) |
| `contribution` | contribution into the fund in `year` |

`closingBalance` on an item is left unused — balances are **computed** by the forecast (they
depend on the chosen funding basis), not stored per line.

## Calculations (`reserveFund.calc.js`, pure & unit-testable)

**Remaining Useful Life** (years), at the plan's base year:

```
RUL = null                              if expectedLifeYears is unknown
RUL = expectedLifeYears                 if there is no install date (assume new at baseYear)
RUL = max(0, expectedLifeYears − (baseYear − installYear))   otherwise
```

**Replacement Year** = `baseYear + RUL`.

**Replacement Cost Projection** (compound inflation):

```
projectedCost = replacementCost × (1 + inflationRate) ^ (replacementYear − baseYear)
```

**Replacement schedule** — replacements RECUR every `expectedLifeYears` within the horizon
(a roof replaced in 2035 with a 25-year life is replaced again in 2060), each occurrence
inflated to its own year. Assets with no expected life or no replacement cost are skipped.

**Funding projection** — for each forecast year:

```
opening(y)  = closing(y−1)                       (plan.openingBalance for the first year)
interest(y) = opening(y) × interestRate
closing(y)  = opening(y) + interest(y) + contribution(y) − expenditure(y)
```

**Funding requirement** — `recommendedAnnualContribution` is the smallest *level* (constant)
annual contribution that keeps the closing balance ≥ 0 in every year (the "fully funded"
contribution), solved by binary search because interest compounding has no clean closed form.

> Worked example (verified): Roof installed 2010, 25-yr life, $200k, base year 2026 →
> RUL 9, replacement 2035, projected cost **$260,954.64** = 200000 × 1.03⁹.

## Generating a plan from assets

`POST /reserve-funds/:id/generate` reads the plan's building assets and writes one item per
replacement occurrence within the horizon. Inputs that drive it: **expected lifespan**,
**install date** (→ remaining useful life), **replacement cost**, **asset status** and the
plan's **inflation rate**.

- `mode: "replace"` (default) deletes existing **asset-linked** items first, then regenerates;
  `"append"` keeps them. **Manual (asset-less) items are never touched.**
- `includeRetired: false` (default) skips `REPLACED` / `DECOMMISSIONED` assets.

Response: `{ assetsConsidered, assetsSkipped, itemsCreated, replacementForecast, forecast }`
— so a single call both persists the schedule and returns the full projection.

## Forecast response shape

`GET /reserve-funds/:id/forecast` returns:

```jsonc
{
  "planId": "…", "buildingId": "…", "baseYear": 2026, "horizonYears": 30,
  "fundingBasis": "level",
  "parameters": { "openingBalance": 100000, "inflationRate": 0.03, "interestRate": 0.02 },
  "recommendedAnnualContribution": 12699.43,         // Funding Requirement (level funding)
  "summary": {
    "totalExpenditure": 338853.01, "totalContributions": 380982.9,
    "minimumBalance": 0.03, "endingBalance": 42129.92, "fullyFunded": true,
    "peakExpenditure": { "year": 2035, "amount": 260954.64 }
  },
  "years": [ { "year": 2026, "openingBalance": 100000, "contribution": 12699.43,
               "interest": 2000, "expenditure": 0, "closingBalance": 114699.43,
               "items": [] }, … ],                   // Forecast Years
  "capitalExpenditureProjections": [ { "year": 2035, "amount": 260954.64 },
                                     { "year": 2041, "amount": 77898.37 } ]  // CapEx Projections
}
```

`funding=as_entered` (default) uses the contributions stored on the items; `funding=level`
uses `recommendedAnnualContribution` for every year.

## Isolation & integrity notes

- **Three-way scoping.** Every query runs through `scopedTransaction`, so `companyId` is
  injected by `tenantClient` *and* re-enforced by PostgreSQL RLS. `companyId` is never written
  in query bodies; creates stamp the caller's `companyId`. A foreign `:id` returns `404`.
  Items are additionally narrowed by `planId`, but isolation never depends on that untrusted id.
- **Building scoping.** `buildingId` is validated against the tenant's buildings
  (`400 INVALID_BUILDING`). `assessmentId` (`400 INVALID_ASSESSMENT`) and item `assetId`
  (`400 INVALID_ASSET`) must belong to the **same building**. Generation only ever reads the
  plan's own building's assets.
- **Year window.** Item years are constrained to the plan's forecast window
  (`400 ITEM_YEAR_OUT_OF_RANGE`).
- **Uniqueness.** `(planId, year, assetId)` is unique (DB constraint); a duplicate asset/year
  line is a friendly `409 RESERVE_FUND_ITEM_DUPLICATE` (P2002 backstop). NULL `assetId`
  (manual lines) are exempt — Postgres treats NULLs as distinct.
- **Delete semantics.** Plans are **soft-deleted** (`deletedAt`); items are **hard-deleted**
  (line entries, no soft-delete column). Deleting a plan cascades to its items (FK).
- **Audit.** `createdById` is taken from the authenticated principal — never the request body.

## Error codes

| Code | Status | When |
| --- | --- | --- |
| `RESERVE_FUND_NOT_FOUND` | 404 | plan absent or in another tenant |
| `RESERVE_FUND_ITEM_NOT_FOUND` | 404 | item absent / not under this plan |
| `RESERVE_FUND_ITEM_DUPLICATE` | 409 | `(planId, year, assetId)` already exists |
| `INVALID_BUILDING` | 400 | `buildingId` not in the tenant |
| `INVALID_ASSESSMENT` | 400 | `assessmentId` not in the plan's building |
| `INVALID_ASSET` | 400 | item `assetId` not in the plan's building |
| `ITEM_YEAR_OUT_OF_RANGE` | 400 | item `year` outside the plan window |
| `VALIDATION_ERROR` | 400 | Zod schema failure (with field `details`) |
```

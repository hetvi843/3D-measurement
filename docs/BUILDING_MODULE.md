# Building Management Module

ASC 3D Takeoff — Building Management

> Status: **source code only.** No migrations, DB execution, or deployment. Builds on the
> Authentication (`docs/AUTHENTICATION_ARCHITECTURE.md`) and Multi-Tenancy
> (`docs/MULTITENANCY_IMPLEMENTATION.md`) foundations — every query is tenant-scoped.

## Layers

```
routes/building.routes.js     authenticate → resolveTenant → validate → requireRole → controller
buildings/building.controller HTTP/JSON shaping only (req.tenant + validated DTO)
services/BuildingService.js    business rules (project ownership, unique code, 404/409)
repositories/BuildingRepository.js  tenant-scoped persistence (scopedTransaction → RLS + companyId)
validators/building.dto.js     Zod schemas (4 field groups)
```

## Endpoints

Mounted at `/buildings` via `mountBuildings(app)` in `server.js`. All require a Bearer
access token; the router applies `authenticate` + `resolveTenant` to every route.

| Method & path | Role | Body / Query | Success |
| --- | --- | --- | --- |
| `GET /buildings` | any tenant user | query: `status`, `projectId`, `search`, `includeDeleted`, `page`, `pageSize` | `200` `{ data: [...], pagination }` |
| `GET /buildings/:id` | any tenant user | — | `200` `{ data }` (404 if absent/foreign) |
| `POST /buildings` | COMPANY_ADMIN, INSPECTOR | create DTO | `201` `{ data }` + `Location` |
| `PUT /buildings/:id` | COMPANY_ADMIN, INSPECTOR | partial DTO | `200` `{ data }` |
| `DELETE /buildings/:id` | COMPANY_ADMIN | — | `204` (soft delete) |

SUPER_ADMIN passes every role gate. Errors use the shared envelope
`{ error: { code, message, details? } }`.

## Supported fields (4 groups)

The request body is flat but composed from four logical groups in `building.dto.js`:

1. **Building Information** — `name` (required), `code` (unique per company), `projectId`
   (optional, must belong to the same tenant), `status` (`ACTIVE` | `INACTIVE` |
   `DECOMMISSIONED`, default `ACTIVE`).
2. **Address Information** — `addressLine1`, `addressLine2`, `city`, `region`,
   `postalCode`, `country` (ISO-3166 alpha-2, upper-cased).
3. **Construction Information** — `yearBuilt` (1800…+5y), `storeys`, `grossFloorAreaSqm`
   (→ `Decimal(12,2)`, returned as a number).
4. **Building Metadata** — `metadata`, free-form JSON object for tenant-specific extras.

## Isolation & integrity notes

- `companyId` is never written in query bodies — it is injected by `tenantClient` and
  re-enforced by RLS (`scopedTransaction`). A foreign `:id` returns 404, never another
  tenant's row. Creates stamp the caller's `companyId`, overriding any payload value.
- `code` uniqueness is checked in the service for a friendly `409 BUILDING_CODE_TAKEN`,
  with the DB unique index (`@@unique([companyId, code])`) as the backstop (P2002 → 409).
- `projectId` is validated against the tenant's own projects (`400 INVALID_PROJECT`) so a
  building cannot be attached to another tenant's project.
- Delete is a **soft delete** (`deletedAt`); list excludes soft-deleted rows unless
  `includeDeleted=true`.

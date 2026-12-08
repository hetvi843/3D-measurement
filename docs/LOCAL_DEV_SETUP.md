# Local Development Setup — Database Foundation

Get a working local PostgreSQL + Prisma environment for ASC 3D Takeoff. This phase covers
the **database only**; no auth/API/UI yet.

## Prerequisites

- Node.js 18+ and npm
- Docker Desktop (for the local PostgreSQL container)

## 1. Environment files

```bash
# from the repo root
cp .env.example .env                 # docker-compose vars (POSTGRES_*, SEED_*, AI keys)
cp server/.env.example server/.env   # Prisma/server vars (DATABASE_URL, SEED_*)
```

Edit both and set strong values for `POSTGRES_PASSWORD`, `SEED_SUPERADMIN_EMAIL`, and
`SEED_SUPERADMIN_PASSWORD`. Keep the password consistent between the root `.env`
(`POSTGRES_PASSWORD`) and the `DATABASE_URL` in `server/.env`.

> `server/.env` `DATABASE_URL` defaults to `localhost:5432` so you can run the Prisma CLI
> from your host against the Dockerized database.

## 2. Start PostgreSQL

```bash
# from the repo root — starts just the database
docker compose up -d db

# confirm it's healthy
docker compose ps
```

This creates the `asc_takeoff` database and a persistent named volume `pgdata`
(data survives `docker compose down`; remove it with `docker compose down -v`).

## 3. Install server dependencies

```bash
cd server
npm install
```

## 4. Apply migrations + generate the client

```bash
# still in server/
npx prisma migrate deploy     # applies 0001_init + 0002_rls_policies
npm run prisma:generate       # generates the Prisma client
```

## 5. Seed reference data

```bash
npm run db:seed
```

Creates the global asset categories, the bootstrap super admin (from `server/.env`), and a
dev-only sample tenant (Demo Property Management → Royal Oak Tower with 2026/2029
assessments).

## 6. Inspect

```bash
npm run prisma:studio         # opens Prisma Studio in the browser
```

You should see the `companies`, `users`, `buildings`, `assessments`, `asset_categories`,
etc. tables populated.

## Resetting

```bash
npm run db:reset              # drops, re-migrates, and re-seeds (DEV ONLY)
```

## Exercising Row-Level Security locally (optional)

By default you connect as the Postgres superuser, which **bypasses RLS**. To see isolation
in action, create the `app_user` role (see `DATABASE_BOOTSTRAP.md`), point `DATABASE_URL`
at it, then in a `psql` session:

```sql
SET app.current_company = '<a-company-uuid>';
SET app.is_super_admin  = 'off';
SELECT name FROM buildings;     -- only that company's buildings are visible
```

The application will set these per request automatically once the Auth & Multi-Tenancy
phase lands.

## Troubleshooting

- **`P1001 can't reach database`** — is `docker compose ps` showing `db` healthy? Is
  `DATABASE_URL` host `localhost` (host-run) vs `db` (inside compose)?
- **`relation already exists` on migrate** — your DB already has the schema; use
  `npm run db:reset` (dev) or check `npx prisma migrate status`.
- **Seed says super admin skipped** — `SEED_SUPERADMIN_EMAIL/PASSWORD` not set in
  `server/.env`.
- **Port 5432 in use** — another Postgres is running; stop it or change the host port
  mapping in `docker-compose.yml`.

// Prisma client singleton.
//
// This is the BASE (privileged) client only — it does NOT apply tenant scoping.
// The request-scoped, tenant-bound client (Prisma extension that injects companyId and
// sets `app.current_company` for RLS) is introduced in the Auth & Multi-Tenancy phase.
// Until then, use this only for migrations/seeding/health checks, never to serve
// tenant data to end users.
//
// A single instance is reused across hot-reloads in development to avoid exhausting
// database connections.

import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis;

export const prisma =
  globalForPrisma.__ascPrisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === 'production'
        ? ['warn', 'error']
        : ['query', 'warn', 'error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__ascPrisma = prisma;
}

export default prisma;

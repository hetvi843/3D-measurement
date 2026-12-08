// ASC 3D Takeoff — database seed (idempotent).
//
// Seeds ONLY reference data + a bootstrap operator:
//   A. Global AssetCategory lookups (companyId = NULL)         -> always
//   B. Bootstrap SUPER_ADMIN (credentials from env)            -> always (if absent)
//   C. Dev-only sample tenant (Royal Oak Tower + assessments)  -> NODE_ENV !== production
//
// Password hashing: Argon2id (project standard — bcrypt is not used anywhere).
//
// Run with: npm run db:seed   (or `prisma migrate reset` / `prisma db seed`)
//
// IMPORTANT: run this using the privileged (owner/superuser) DATABASE_URL. That role
// bypasses Row-Level Security, which is required because the seed writes global rows
// (NULL-company asset categories) and the cross-tenant SUPER_ADMIN user.

import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import dotenv from 'dotenv';

dotenv.config();

const prisma = new PrismaClient();

// Argon2id parameters — keep in sync with the auth phase so re-hashing isn't needed.
const ARGON2_OPTS = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
};

const hashPassword = (plain) => argon2.hash(plain, ARGON2_OPTS);

// A. Global asset categories (companyId = NULL). Useful-life baselines are starting
//    points a company can override per asset.
const GLOBAL_ASSET_CATEGORIES = [
  { code: 'BOILER', name: 'Boilers', defaultUsefulLifeYrs: 25 },
  { code: 'ROOF', name: 'Roof Systems', defaultUsefulLifeYrs: 25 },
  { code: 'ELEVATOR', name: 'Elevators', defaultUsefulLifeYrs: 30 },
  { code: 'GARAGE_DOOR', name: 'Garage Doors', defaultUsefulLifeYrs: 20 },
  { code: 'SECURITY', name: 'Security Systems', defaultUsefulLifeYrs: 10 },
  { code: 'HVAC', name: 'HVAC', defaultUsefulLifeYrs: 20 },
  { code: 'EXT_COATING', name: 'Exterior Coatings', defaultUsefulLifeYrs: 12 },
  { code: 'FIRE', name: 'Fire Systems', defaultUsefulLifeYrs: 25 },
  { code: 'ELECTRICAL', name: 'Electrical Systems', defaultUsefulLifeYrs: 30 },
];

async function seedAssetCategories() {
  for (const cat of GLOBAL_ASSET_CATEGORIES) {
    // Composite unique is (companyId, code); for global rows companyId is NULL, so we
    // look up explicitly rather than rely on upsert-by-unique (NULL is not matchable).
    const existing = await prisma.assetCategory.findFirst({
      where: { companyId: null, code: cat.code },
    });
    if (existing) {
      await prisma.assetCategory.update({
        where: { id: existing.id },
        data: { name: cat.name, defaultUsefulLifeYrs: cat.defaultUsefulLifeYrs },
      });
    } else {
      await prisma.assetCategory.create({
        data: { companyId: null, ...cat },
      });
    }
  }
  console.log(`✓ Asset categories seeded (${GLOBAL_ASSET_CATEGORIES.length})`);
}

async function seedSuperAdmin() {
  const email = process.env.SEED_SUPERADMIN_EMAIL;
  const password = process.env.SEED_SUPERADMIN_PASSWORD;

  if (!email || !password) {
    console.warn(
      '⚠ SEED_SUPERADMIN_EMAIL / SEED_SUPERADMIN_PASSWORD not set — skipping super admin.'
    );
    return;
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`✓ Super admin already exists (${email}) — left unchanged`);
    return;
  }

  await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(password),
      firstName: 'Platform',
      lastName: 'Admin',
      role: 'SUPER_ADMIN',
      companyId: null, // cross-tenant
      isActive: true,
    },
  });
  console.log(`✓ Super admin created (${email})`);
}

async function seedSampleTenant() {
  if (process.env.NODE_ENV === 'production') return;

  const company = await prisma.company.upsert({
    where: { slug: 'demo-co' },
    update: {},
    create: {
      name: 'Demo Property Management',
      slug: 'demo-co',
      status: 'ACTIVE',
      settings: {
        create: {
          measurementUnit: 'METRIC',
          currency: 'CAD',
          timezone: 'America/Toronto',
        },
      },
    },
  });

  const adminEmail = 'admin@demo-co.test';
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existingAdmin) {
    await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: await hashPassword('demo-password-change-me'),
        firstName: 'Demo',
        lastName: 'Admin',
        role: 'COMPANY_ADMIN',
        companyId: company.id,
      },
    });
  }

  const building = await prisma.building.upsert({
    where: { companyId_code: { companyId: company.id, code: 'ROT-01' } },
    update: {},
    create: {
      companyId: company.id,
      name: 'Royal Oak Tower',
      code: 'ROT-01',
      addressLine1: '100 Royal Oak Ave',
      city: 'Toronto',
      region: 'ON',
      country: 'CA',
      yearBuilt: 1998,
      storeys: 22,
      status: 'ACTIVE',
    },
  });

  // Building-first: repeated assessments over the years against the SAME building.
  for (const year of [2026, 2029]) {
    await prisma.assessment.upsert({
      where: {
        buildingId_assessmentYear_title: {
          buildingId: building.id,
          assessmentYear: year,
          title: `${year} Reserve Fund Study`,
        },
      },
      update: {},
      create: {
        companyId: company.id,
        buildingId: building.id,
        title: `${year} Reserve Fund Study`,
        assessmentYear: year,
        status: year <= 2026 ? 'COMPLETED' : 'DRAFT',
      },
    });
  }

  console.log('✓ Dev sample tenant seeded (Demo Property Management / Royal Oak Tower)');
}

async function main() {
  console.log('Seeding ASC 3D Takeoff database...');
  await seedAssetCategories();
  await seedSuperAdmin();
  await seedSampleTenant();
  console.log('Seed complete.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

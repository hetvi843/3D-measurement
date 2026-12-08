// ASC 3D Takeoff — P1 cross-company open: ProjectService.resolveTenant.
//
// A SUPER_ADMIN acts within one selected company at a time but may open a project in ANY
// company. resolveTenant must look the project up GLOBALLY for a super admin (so a project
// owned by another company resolves), while a regular user stays strictly scoped to their own.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProjectService } from '../src/services/ProjectService.js';
import { TenantContext } from '../src/tenancy/TenantContext.js';

const OWNER = 'company-B';

// Fake repo modelling tenant scoping: a scoped context for the WRONG company sees nothing;
// an unscoped context (companyId null → super admin global) sees the project.
const repo = {
  async getById(ctx, id) {
    if (id !== 'proj-1') return null;
    if (ctx.companyId && ctx.companyId !== OWNER) return null; // scoped to the wrong company
    return { id: 'proj-1', name: 'The Bentley', companyId: OWNER };
  },
};

const superAdminOnOtherCompany = new TenantContext({
  companyId: 'company-A', // has the WRONG company selected
  userId: 'sa',
  role: 'SUPER_ADMIN',
  isSuperAdmin: true,
});

const regularUserOnOtherCompany = new TenantContext({
  companyId: 'company-A',
  userId: 'u1',
  role: 'INSPECTOR',
  isSuperAdmin: false,
});

test('super admin resolves a cross-company project globally (returns its owning company)', async () => {
  const svc = new ProjectService(repo);
  const info = await svc.resolveTenant(superAdminOnOtherCompany, 'proj-1');
  assert.deepEqual(info, { id: 'proj-1', name: 'The Bentley', companyId: OWNER });
});

test('regular user cannot resolve a project outside their company (404)', async () => {
  const svc = new ProjectService(repo);
  await assert.rejects(() => svc.resolveTenant(regularUserOnOtherCompany, 'proj-1'), /not found/i);
});

test('resolveTenant 404s for a missing project', async () => {
  const svc = new ProjectService(repo);
  await assert.rejects(() => svc.resolveTenant(superAdminOnOtherCompany, 'nope'), /not found/i);
});

// ASC 3D Takeoff — AiConfigRepository.
//
// Tenant-scoped persistence for Settings → AI Configuration. Like every repository here, each
// statement runs through `scopedTransaction`, so companyId is stamped by the application layer
// AND enforced by Postgres RLS — one company can never read or write another's provider keys.
//
// The ciphertext goes in and out of here untouched: this layer stores what the service sealed and
// returns what it must open. No plaintext key exists at this level.

import { scopedTransaction } from '../tenancy/withRlsContext.js';

export class AiConfigRepository {
  list(context) {
    return scopedTransaction(context, (db) =>
      db.aiProviderConfig.findMany({ orderBy: [{ isDefault: 'desc' }, { provider: 'asc' }] })
    );
  }

  find(context, provider) {
    return scopedTransaction(context, (db) => db.aiProviderConfig.findFirst({ where: { provider } }));
  }

  findDefault(context) {
    return scopedTransaction(context, (db) =>
      db.aiProviderConfig.findFirst({ where: { isDefault: true, enabled: true } })
    );
  }

  /**
   * Create-or-replace one provider's configuration.
   *
   * `upsert` is not available on the tenant-scoped client (it blocks the query forms that cannot
   * be safely tenant-filtered), so this is an explicit find → update-or-create inside ONE
   * transaction — which is also what makes the "exactly one default" invariant atomic.
   */
  save(context, provider, data, { makeDefault = false } = {}) {
    return scopedTransaction(context, async (db) => {
      const existing = await db.aiProviderConfig.findFirst({ where: { provider } });

      if (makeDefault) {
        // Exactly one default per company. Cleared in the same transaction as the write that
        // sets the new one, so there is no instant in which a company has two defaults or none.
        await db.aiProviderConfig.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      }

      if (existing) {
        await db.aiProviderConfig.updateMany({
          where: { id: existing.id },
          data: { ...data, ...(makeDefault ? { isDefault: true } : {}) },
        });
        return db.aiProviderConfig.findFirst({ where: { id: existing.id } });
      }

      // The first provider a company connects becomes its default — otherwise it would be
      // configured, valid, and used by nothing.
      const noneYet = (await db.aiProviderConfig.count()) === 0;
      return db.aiProviderConfig.create({
        data: { ...data, provider, isDefault: makeDefault || noneYet },
      });
    });
  }

  /** Promote one provider to the company default (and demote the rest). */
  setDefault(context, provider) {
    return scopedTransaction(context, async (db) => {
      const target = await db.aiProviderConfig.findFirst({ where: { provider } });
      if (!target) return null;
      await db.aiProviderConfig.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      await db.aiProviderConfig.updateMany({ where: { id: target.id }, data: { isDefault: true, enabled: true } });
      return db.aiProviderConfig.findFirst({ where: { id: target.id } });
    });
  }

  /** Record the outcome of a Test Connection. Never inferred — only ever what actually happened. */
  recordTest(context, provider, { status, statusMessage, latencyMs }) {
    return scopedTransaction(context, async (db) => {
      const existing = await db.aiProviderConfig.findFirst({ where: { provider } });
      if (!existing) return null;
      await db.aiProviderConfig.updateMany({
        where: { id: existing.id },
        data: {
          status,
          statusMessage: statusMessage ? String(statusMessage).slice(0, 500) : null,
          latencyMs: latencyMs ?? null,
          lastTestedAt: new Date(),
        },
      });
      return db.aiProviderConfig.findFirst({ where: { id: existing.id } });
    });
  }

  /**
   * Remove a provider's configuration (and its key with it).
   *
   * If the removed provider was the default, the next enabled one inherits the role — a company
   * that still has a usable provider should never be left with none selected.
   */
  remove(context, provider) {
    return scopedTransaction(context, async (db) => {
      const existing = await db.aiProviderConfig.findFirst({ where: { provider } });
      if (!existing) return false;

      await db.aiProviderConfig.deleteMany({ where: { id: existing.id } });

      if (existing.isDefault) {
        const next = await db.aiProviderConfig.findFirst({
          where: { enabled: true },
          orderBy: { createdAt: 'asc' },
        });
        if (next) {
          await db.aiProviderConfig.updateMany({ where: { id: next.id }, data: { isDefault: true } });
        }
      }
      return true;
    });
  }

  // --- AI Skills (TASK 3) ---------------------------------------------------
  //
  // Skills live beside provider configuration because they are the same kind of thing: settings
  // that shape how THIS company's analyses run. They share this repository rather than getting
  // their own so there is one tenant-scoped access path for the AI Configuration screen.

  listSkills(context, { enabledOnly = false } = {}) {
    return scopedTransaction(context, (db) =>
      db.aiSkill.findMany({
        where: enabledOnly ? { enabled: true } : {},
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      })
    );
  }

  findSkill(context, id) {
    return scopedTransaction(context, (db) => db.aiSkill.findFirst({ where: { id } }));
  }

  findSkillByName(context, name) {
    return scopedTransaction(context, (db) => db.aiSkill.findFirst({ where: { name } }));
  }

  createSkill(context, data) {
    return scopedTransaction(context, (db) => db.aiSkill.create({ data }));
  }

  /** Returns the updated row, or null when the id does not belong to this tenant. */
  updateSkill(context, id, data) {
    return scopedTransaction(context, async (db) => {
      const existing = await db.aiSkill.findFirst({ where: { id } });
      if (!existing) return null;
      await db.aiSkill.updateMany({ where: { id }, data });
      return db.aiSkill.findFirst({ where: { id } });
    });
  }

  removeSkill(context, id) {
    return scopedTransaction(context, async (db) => {
      const existing = await db.aiSkill.findFirst({ where: { id } });
      if (!existing) return false;
      await db.aiSkill.deleteMany({ where: { id } });
      return true;
    });
  }
}

export const aiConfigRepository = new AiConfigRepository();
export default aiConfigRepository;

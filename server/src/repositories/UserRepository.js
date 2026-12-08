// ASC 3D Takeoff — UserRepository.
//
// The ONLY place auth touches the `users` table. It uses the BASE (privileged) Prisma
// client deliberately: authentication happens BEFORE any tenant context exists, so it
// must be able to look a user up by email across tenants. Once logged in, all tenant
// data access goes through the request-scoped/RLS-bound client (added with the data
// layer), not this repository.
//
// Soft delete: `deletedAt` marks a user as gone; all lookups exclude soft-deleted rows.

import { prisma } from '../lib/prisma.js';

export class UserRepository {
  constructor(db = prisma) {
    this.db = db;
  }

  /**
   * Look up an active (non-deleted) user by email for login. Email is unique.
   * @param {string} email
   * @returns {Promise<import('@prisma/client').User|null>}
   */
  findByEmail(email) {
    return this.db.user.findFirst({
      where: { email: email.toLowerCase().trim(), deletedAt: null },
    });
  }

  /**
   * Look up an active user by id (used by /auth/me and refresh).
   * @param {string} id
   * @returns {Promise<import('@prisma/client').User|null>}
   */
  findById(id) {
    return this.db.user.findFirst({
      where: { id, deletedAt: null },
    });
  }

  /**
   * Stamp the last successful login time.
   * @param {string} id
   * @returns {Promise<void>}
   */
  async updateLastLogin(id) {
    await this.db.user.update({
      where: { id },
      data: { lastLoginAt: new Date() },
    });
  }

  /**
   * Transparently upgrade a password hash to the current argon2 policy after a
   * successful verify. Best-effort: never blocks the login it follows.
   * @param {string} id
   * @param {string} passwordHash
   * @returns {Promise<void>}
   */
  async updatePasswordHash(id, passwordHash) {
    await this.db.user.update({
      where: { id },
      data: { passwordHash },
    });
  }
}

export const userRepository = new UserRepository();
export default userRepository;

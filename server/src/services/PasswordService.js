// ASC 3D Takeoff — PasswordService.
//
// Owns all password hashing/verification. The rest of the app never touches argon2
// directly. Algorithm: Argon2id (memory-hard, side-channel resistant) — the project
// standard. bcrypt is NOT used anywhere (the legacy docs/AUTH_FLOW.md mention of bcrypt
// is superseded by docs/AUTHENTICATION_ARCHITECTURE.md).

import argon2 from 'argon2';
import { ARGON2_OPTIONS } from '../auth/auth.config.js';

const OPTS = {
  type: argon2.argon2id,
  ...ARGON2_OPTIONS,
};

export class PasswordService {
  /**
   * Hash a plaintext password. The returned PHC string embeds the salt + parameters,
   * so no separate salt column is needed.
   * @param {string} plain
   * @returns {Promise<string>} argon2id PHC hash for users.passwordHash
   */
  async hash(plain) {
    if (typeof plain !== 'string' || plain.length === 0) {
      throw new TypeError('Password must be a non-empty string');
    }
    return argon2.hash(plain, OPTS);
  }

  /**
   * Constant-time verification of a candidate password against a stored hash.
   * Never throws on a mismatch — returns false. A malformed/foreign hash also
   * yields false rather than leaking the parse error.
   * @param {string} hash stored argon2 PHC string
   * @param {string} plain candidate password
   * @returns {Promise<boolean>}
   */
  async verify(hash, plain) {
    if (!hash || !plain) return false;
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  /**
   * Whether a stored hash was produced with weaker parameters than the current policy
   * and should be transparently re-hashed on the user's next successful login.
   * @param {string} hash
   * @returns {boolean}
   */
  needsRehash(hash) {
    try {
      return argon2.needsRehash(hash, OPTS);
    } catch {
      return false;
    }
  }
}

export const passwordService = new PasswordService();
export default passwordService;

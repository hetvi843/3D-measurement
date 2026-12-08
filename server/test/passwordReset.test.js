// ASC 3D Takeoff — password-reset flow tests (node:test, no DB required).
//
// Exercises TokenService's reset-token helpers and PasswordResetService end-to-end
// against in-memory fakes for the repositories + password hasher. This pins the security
// behaviours the feature promises: single-use tokens, expiry, anti-enumeration, hashing
// the raw token, and revoking refresh tokens on a successful reset.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { TokenService } from '../src/services/TokenService.js';
import { PasswordResetService } from '../src/services/PasswordResetService.js';
import { InvalidTokenError } from '../src/auth/auth.errors.js';

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

function makeFakeUsers(user) {
  return {
    calls: [],
    async findByEmail(email) {
      this.calls.push(['findByEmail', email]);
      return user && user.email === email ? user : null;
    },
  };
}

// In-memory stand-in for PasswordResetTokenRepository.
function makeFakeResetTokens(initial = []) {
  return {
    rows: [...initial],
    invalidated: [],
    committed: [],
    async create({ userId, tokenHash, expiresAt }) {
      const row = { id: crypto.randomUUID(), userId, tokenHash, expiresAt, usedAt: null };
      this.rows.push(row);
      return row;
    },
    async findByHash(tokenHash) {
      return this.rows.find((r) => r.tokenHash === tokenHash) ?? null;
    },
    async invalidateAllForUser(userId) {
      let count = 0;
      for (const r of this.rows) {
        if (r.userId === userId && !r.usedAt) {
          r.usedAt = new Date();
          count += 1;
        }
      }
      this.invalidated.push(userId);
      return count;
    },
    async commitReset({ tokenId, userId, passwordHash }) {
      const row = this.rows.find((r) => r.id === tokenId);
      if (row) row.usedAt = new Date();
      this.committed.push({ tokenId, userId, passwordHash });
      return { refreshTokensRevoked: 1 };
    },
  };
}

const fakePasswords = {
  async hash(plain) {
    return `hashed:${plain}`;
  },
};

// Silent logger so test output stays clean.
const silentLogger = { log() {} };

function makeService({ user, resetTokens } = {}) {
  const tokens = new TokenService();
  const users = makeFakeUsers(user);
  const resets = resetTokens ?? makeFakeResetTokens();
  const service = new PasswordResetService({
    users,
    resetTokens: resets,
    passwords: fakePasswords,
    tokens,
    logger: silentLogger,
  });
  return { service, tokens, users, resets };
}

const ACTIVE_USER = {
  id: crypto.randomUUID(),
  email: 'user@example.com',
  isActive: true,
};

// ---------------------------------------------------------------------------
// TokenService — reset-token helpers
// ---------------------------------------------------------------------------

test('generatePasswordResetToken stores only a SHA-256 hash of the raw token', () => {
  const tokens = new TokenService();
  const { token, tokenHash, expiresAt } = tokens.generatePasswordResetToken();

  assert.ok(token.length >= 20, 'raw token has real entropy');
  const expected = crypto.createHash('sha256').update(token).digest('hex');
  assert.equal(tokenHash, expected, 'persisted hash is sha256(token)');
  assert.notEqual(tokenHash, token, 'raw token is never the stored value');

  const minutesOut = (expiresAt.getTime() - Date.now()) / 60000;
  assert.ok(minutesOut > 29 && minutesOut <= 30, 'expires ~30 minutes out');
});

test('isResetUsable / assertResetUsable distinguish valid, used, expired, missing', () => {
  const tokens = new TokenService();
  const future = new Date(Date.now() + 60000);
  const past = new Date(Date.now() - 60000);

  assert.equal(tokens.isResetUsable({ expiresAt: future, usedAt: null }), true);
  assert.equal(tokens.isResetUsable({ expiresAt: future, usedAt: new Date() }), false);
  assert.equal(tokens.isResetUsable({ expiresAt: past, usedAt: null }), false);
  assert.equal(tokens.isResetUsable(null), false);

  assert.doesNotThrow(() => tokens.assertResetUsable({ expiresAt: future, usedAt: null }));
  assert.throws(() => tokens.assertResetUsable(null), InvalidTokenError);
  assert.throws(
    () => tokens.assertResetUsable({ expiresAt: future, usedAt: new Date() }),
    /already been used/
  );
  assert.throws(
    () => tokens.assertResetUsable({ expiresAt: past, usedAt: null }),
    /expired/
  );
});

// ---------------------------------------------------------------------------
// requestReset — anti-enumeration
// ---------------------------------------------------------------------------

test('requestReset issues a token for an active user and burns earlier ones', async () => {
  const { service, resets } = makeService({ user: ACTIVE_USER });

  await service.requestReset(ACTIVE_USER.email);

  assert.deepEqual(resets.invalidated, [ACTIVE_USER.id], 'older links invalidated first');
  const live = resets.rows.filter((r) => !r.usedAt);
  assert.equal(live.length, 1, 'exactly one live token after request');
  assert.equal(live[0].userId, ACTIVE_USER.id);
  assert.ok(live[0].tokenHash && live[0].tokenHash.length === 64, 'stored a sha256 hash');
});

test('requestReset is a no-op for an unknown email (no enumeration)', async () => {
  const { service, resets } = makeService({ user: ACTIVE_USER });
  await service.requestReset('nobody@example.com');
  assert.equal(resets.rows.length, 0, 'no token created for unknown email');
  assert.equal(resets.invalidated.length, 0);
});

test('requestReset is a no-op for a deactivated account', async () => {
  const inactive = { ...ACTIVE_USER, isActive: false };
  const { service, resets } = makeService({ user: inactive });
  await service.requestReset(inactive.email);
  assert.equal(resets.rows.length, 0);
});

test('buildResetUrl points at the SPA reset page with the raw token', () => {
  const { service } = makeService({ user: ACTIVE_USER });
  const url = service.buildResetUrl('abc123');
  assert.match(url, /\/reset-password\?token=abc123$/);
});

// ---------------------------------------------------------------------------
// verifyToken
// ---------------------------------------------------------------------------

test('verifyToken reports valid / invalid correctly', async () => {
  const { service, tokens, resets } = makeService({ user: ACTIVE_USER });
  await service.requestReset(ACTIVE_USER.email);

  // Reconstruct a usable scenario by minting a known token directly.
  const { token, tokenHash, expiresAt } = tokens.generatePasswordResetToken();
  resets.rows.push({ id: crypto.randomUUID(), userId: ACTIVE_USER.id, tokenHash, expiresAt, usedAt: null });

  assert.deepEqual(await service.verifyToken(token), { valid: true });
  assert.deepEqual(await service.verifyToken('not-a-real-token'), { valid: false });
  assert.deepEqual(await service.verifyToken(''), { valid: false });
});

test('verifyToken rejects a used or expired token', async () => {
  const tokens = new TokenService();
  const resets = makeFakeResetTokens();
  const service = new PasswordResetService({
    users: makeFakeUsers(ACTIVE_USER),
    resetTokens: resets,
    passwords: fakePasswords,
    tokens,
    logger: silentLogger,
  });

  const used = tokens.generatePasswordResetToken();
  resets.rows.push({ id: 'u', userId: ACTIVE_USER.id, tokenHash: used.tokenHash, expiresAt: used.expiresAt, usedAt: new Date() });
  assert.deepEqual(await service.verifyToken(used.token), { valid: false });

  const expired = tokens.generatePasswordResetToken();
  resets.rows.push({ id: 'e', userId: ACTIVE_USER.id, tokenHash: expired.tokenHash, expiresAt: new Date(Date.now() - 1000), usedAt: null });
  assert.deepEqual(await service.verifyToken(expired.token), { valid: false });
});

// ---------------------------------------------------------------------------
// resetPassword
// ---------------------------------------------------------------------------

test('resetPassword sets the new hash, burns the token and revokes sessions', async () => {
  const tokens = new TokenService();
  const resets = makeFakeResetTokens();
  const minted = tokens.generatePasswordResetToken();
  resets.rows.push({ id: 'tok', userId: ACTIVE_USER.id, tokenHash: minted.tokenHash, expiresAt: minted.expiresAt, usedAt: null });

  const service = new PasswordResetService({
    users: makeFakeUsers(ACTIVE_USER),
    resetTokens: resets,
    passwords: fakePasswords,
    tokens,
    logger: silentLogger,
  });

  const result = await service.resetPassword(minted.token, 'NewPassw0rd');
  assert.deepEqual(result, { success: true });
  assert.equal(resets.committed.length, 1, 'commitReset ran once');
  assert.deepEqual(resets.committed[0], {
    tokenId: 'tok',
    userId: ACTIVE_USER.id,
    passwordHash: 'hashed:NewPassw0rd',
  });
  assert.ok(resets.rows.find((r) => r.id === 'tok').usedAt, 'token burned');
});

test('resetPassword cannot reuse an already-used token', async () => {
  const tokens = new TokenService();
  const resets = makeFakeResetTokens();
  const minted = tokens.generatePasswordResetToken();
  resets.rows.push({ id: 'tok', userId: ACTIVE_USER.id, tokenHash: minted.tokenHash, expiresAt: minted.expiresAt, usedAt: null });

  const service = new PasswordResetService({
    users: makeFakeUsers(ACTIVE_USER),
    resetTokens: resets,
    passwords: fakePasswords,
    tokens,
    logger: silentLogger,
  });

  await service.resetPassword(minted.token, 'NewPassw0rd');
  await assert.rejects(
    () => service.resetPassword(minted.token, 'AnotherPass1'),
    InvalidTokenError,
    'second use is rejected'
  );
  assert.equal(resets.committed.length, 1, 'no second commit');
});

test('resetPassword rejects an expired token', async () => {
  const tokens = new TokenService();
  const resets = makeFakeResetTokens();
  const minted = tokens.generatePasswordResetToken();
  resets.rows.push({ id: 'tok', userId: ACTIVE_USER.id, tokenHash: minted.tokenHash, expiresAt: new Date(Date.now() - 1000), usedAt: null });

  const service = new PasswordResetService({
    users: makeFakeUsers(ACTIVE_USER),
    resetTokens: resets,
    passwords: fakePasswords,
    tokens,
    logger: silentLogger,
  });

  await assert.rejects(() => service.resetPassword(minted.token, 'NewPassw0rd'), /expired/);
  assert.equal(resets.committed.length, 0);
});

test('resetPassword rejects an unknown token', async () => {
  const { service, resets } = makeService({ user: ACTIVE_USER });
  await assert.rejects(
    () => service.resetPassword('completely-unknown-token', 'NewPassw0rd'),
    InvalidTokenError
  );
  assert.equal(resets.committed.length, 0);
});

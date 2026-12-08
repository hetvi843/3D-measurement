// ASC 3D Takeoff — secret storage (AES-256-GCM).
//
// The one place a secret (today: an AI provider API key) is turned into something safe to put in
// a database column, and back again. Nothing else in the codebase touches a cipher.
//
// The rules this file enforces:
//   • A secret is NEVER stored in plaintext, and NEVER leaves the server. The API returns
//     `hasApiKey` + the last four characters, which is enough to recognise a key and useless to
//     anyone who steals the response.
//   • AES-256-GCM: authenticated encryption. A tampered ciphertext fails to decrypt rather than
//     decrypting to garbage that then gets sent to a vendor.
//   • A fresh random 96-bit IV per encryption — reusing an IV with GCM is catastrophic, so it is
//     generated here and nowhere else.
//   • The stored envelope carries its own version, so the scheme can be rotated later without
//     guessing how an old row was written.
//
// THE KEY ITSELF comes from the environment:
//   AI_CONFIG_ENCRYPTION_KEY   32 bytes, base64 or hex — the right answer, and what production
//                              should set (`openssl rand -base64 32`).
//   JWT_ACCESS_SECRET          the documented fallback (this app's real token-signing secret),
//                              run through HKDF-SHA256 with a distinct info string so the derived
//                              key is NOT the signing key itself. It exists so the feature works
//                              on an existing deployment without a new secret being provisioned
//                              first — it is a real KDF over a real secret, not a hardcoded
//                              default. Rotating JWT_ACCESS_SECRET makes stored provider keys
//                              undecryptable; they are then reported as unreadable and the admin
//                              re-enters them. That is the intended failure mode: a lost key never
//                              silently becomes a wrong key.
//
//                              NOTE: auth.config.js has a DEVELOPMENT default for this secret. A
//                              key derived from a publicly-known string is not a secret, so in
//                              production AI_CONFIG_ENCRYPTION_KEY should always be set explicitly.
//
// There is deliberately NO built-in default key. If neither variable is set the module refuses to
// encrypt, and the API tells the administrator exactly which variable to set.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12; // 96 bits — the GCM standard
const VERSION = 'v1';

export class SecretUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SecretUnavailableError';
    this.code = 'SECRET_KEY_UNAVAILABLE';
  }
}

/**
 * The 32-byte master key, from the environment.
 * @returns {Buffer|null} null when the deployment has configured no secret at all
 */
export function masterKey(env = process.env) {
  const explicit = env.AI_CONFIG_ENCRYPTION_KEY;
  if (explicit) {
    const raw = decodeKey(explicit);
    if (!raw || raw.length !== KEY_BYTES) {
      throw new SecretUnavailableError(
        'AI_CONFIG_ENCRYPTION_KEY must be exactly 32 bytes, base64- or hex-encoded ' +
          '(generate one with: openssl rand -base64 32).'
      );
    }
    return raw;
  }

  // Documented fallback: derive a DISTINCT key from the deployment's existing signing secret.
  const jwtSecret = env.JWT_ACCESS_SECRET;
  if (!jwtSecret) return null;
  return Buffer.from(
    hkdfSync('sha256', Buffer.from(jwtSecret, 'utf8'), Buffer.alloc(0), 'asc-ai-config-secret-v1', KEY_BYTES)
  );
}

/** Whether this deployment can store secrets at all. Surfaced to the UI so it can say so. */
export function secretsAvailable(env = process.env) {
  try {
    return masterKey(env) !== null;
  } catch {
    return false;
  }
}

/**
 * Encrypt a secret for storage.
 * @returns {string} `v1.<iv>.<tag>.<ciphertext>`, all base64url — one opaque column value
 */
export function seal(plaintext, env = process.env) {
  const key = requireKey(env);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, b64(iv), b64(tag), b64(ciphertext)].join('.');
}

/**
 * Decrypt a stored secret.
 * @returns {string|null} null when the envelope is unreadable (wrong key, tampering, corruption)
 */
export function open(envelope, env = process.env) {
  if (typeof envelope !== 'string' || envelope === '') return null;
  const key = requireKey(env);

  const parts = envelope.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) return null;

  try {
    const decipher = createDecipheriv(ALGORITHM, key, unb64(parts[1]));
    decipher.setAuthTag(unb64(parts[2]));
    return Buffer.concat([decipher.update(unb64(parts[3])), decipher.final()]).toString('utf8');
  } catch {
    // Authentication failed: the key changed, or the row was tampered with. Either way the value
    // is not trustworthy and must not be used — the caller reports the key as unreadable.
    return null;
  }
}

/** The tail of a key, for display. Never enough to use, always enough to recognise. */
export function lastFour(secret) {
  const value = String(secret || '');
  return value.length <= 4 ? value : value.slice(-4);
}

/** Constant-time comparison, for anywhere a secret is checked rather than used. */
export function secretEquals(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

// --- internals --------------------------------------------------------------

function requireKey(env) {
  const key = masterKey(env);
  if (!key) {
    throw new SecretUnavailableError(
      'This server cannot store API keys because it has no encryption secret. Set ' +
        'AI_CONFIG_ENCRYPTION_KEY (32 bytes: openssl rand -base64 32) and restart.'
    );
  }
  return key;
}

function decodeKey(value) {
  const trimmed = String(value).trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, 'hex');
  try {
    return Buffer.from(trimmed, 'base64');
  } catch {
    return null;
  }
}

const b64 = (buffer) => buffer.toString('base64url');
const unb64 = (value) => Buffer.from(value, 'base64url');

export default { seal, open, lastFour, masterKey, secretsAvailable, SecretUnavailableError };

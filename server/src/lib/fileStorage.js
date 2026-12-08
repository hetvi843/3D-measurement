// ASC 3D Takeoff — local file storage for takeoff binaries (blueprint page images).
//
// Binaries live on a storage volume; the database only stores a short opaque `storageKey`
// (the file name). This mirrors the existing Document model's `storageKey` pattern and
// keeps the DB lean. The directory is configurable via STORAGE_DIR; in Docker/production
// it should point at a mounted volume (see docker-compose / DEPLOYMENT).
//
// Security: keys are validated against a strict allow-list and resolved INSIDE the storage
// directory, so a malicious key can never traverse the filesystem.

import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Default: <serverRoot>/storage/uploads (this file is at <serverRoot>/src/lib).
const DEFAULT_DIR = path.resolve(__dirname, '../../storage/uploads');

export const STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : DEFAULT_DIR;

// Key = "<uuid>.<ext>" — letters, digits, dot, dash, underscore only. No slashes, no "..".
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  // The ORIGINAL blueprint PDF. Kept alongside the page rasters so a drawing's vector line work
  // can be re-extracted at any time — a parser fix, a better engine, or a drawing uploaded by an
  // older client. Without it, "this page has no vector geometry" was a permanent condition.
  'application/pdf': 'pdf',
};
const EXT_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  pdf: 'application/pdf',
  // A page's extracted vector data (text layer + wall segments) is stored on the volume next to
  // its images, for the same reason: it is large, opaque and only ever fetched whole. Keeping it
  // out of Postgres keeps the DB lean — a big blueprint can carry tens of thousands of segments.
  json: 'application/json',
};

async function ensureDir() {
  await fs.mkdir(STORAGE_DIR, { recursive: true });
}

/** Validate a storage key and resolve it to an absolute path INSIDE the storage dir. */
export function resolveKeyPath(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key) || key.includes('..')) {
    return null;
  }
  const abs = path.resolve(STORAGE_DIR, key);
  // Defense in depth: the resolved path must stay within STORAGE_DIR.
  if (abs !== STORAGE_DIR && !abs.startsWith(STORAGE_DIR + path.sep)) {
    return null;
  }
  return abs;
}

export function contentTypeForKey(key) {
  const ext = path.extname(key).slice(1).toLowerCase();
  return EXT_MIME[ext] || 'application/octet-stream';
}

/**
 * Persist a base64 data URL ("data:image/png;base64,....") to the storage volume.
 * @returns {Promise<{ key: string, mime: string, size: number }>}
 */
export async function saveDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') {
    throw new Error('Expected a data URL string');
  }
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) {
    throw new Error('Malformed data URL');
  }
  const mime = match[1].toLowerCase();
  const isBase64 = Boolean(match[2]);
  const ext = MIME_EXT[mime];
  if (!ext) {
    throw new Error(`Unsupported image type: ${mime}`);
  }
  const buffer = isBase64
    ? Buffer.from(match[3], 'base64')
    : Buffer.from(decodeURIComponent(match[3]), 'utf8');

  await ensureDir();
  const key = `${randomUUID()}.${ext}`;
  const abs = resolveKeyPath(key);
  await fs.writeFile(abs, buffer);
  return { key, mime: EXT_MIME[ext], size: buffer.length };
}

/**
 * Persist a JSON document to the storage volume (a page's extracted vectors).
 * @returns {Promise<{ key: string, mime: string, size: number }>}
 */
export async function saveJson(value) {
  const buffer = Buffer.from(JSON.stringify(value), 'utf8');
  await ensureDir();
  const key = `${randomUUID()}.json`;
  await fs.writeFile(resolveKeyPath(key), buffer);
  return { key, mime: EXT_MIME.json, size: buffer.length };
}

/** Read a JSON document back. Returns null when the key is missing or unreadable. */
export async function readJson(key) {
  const abs = resolveKeyPath(key);
  if (!abs) return null;
  try {
    return JSON.parse(await fs.readFile(abs, 'utf8'));
  } catch {
    return null;
  }
}

/** Whether a file exists for the given key. */
export async function fileExists(key) {
  const abs = resolveKeyPath(key);
  if (!abs) return false;
  try {
    await fs.access(abs);
    return true;
  } catch {
    return false;
  }
}

/** Best-effort delete; never throws (used during cleanup). */
export async function removeKey(key) {
  const abs = resolveKeyPath(key);
  if (!abs) return;
  try {
    await fs.unlink(abs);
  } catch {
    /* already gone — ignore */
  }
}

export default {
  STORAGE_DIR,
  resolveKeyPath,
  contentTypeForKey,
  saveDataUrl,
  saveJson,
  readJson,
  fileExists,
  removeKey,
};

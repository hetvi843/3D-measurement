// ASC 3D Takeoff — the reverse proxy must accept everything the API accepts.
//
// Regression cover for the production data loss of 2026-09-02. Blueprint uploads travel as
// base64 JSON (the source PDF on POST /drawings, each rendered page image on POST
// /drawings/:id/pages), so a single request is several megabytes. Express is configured for
// 50mb — but the deployed nginx site had NO client_max_body_size, so it used nginx's 1 MB
// default and 413'd every detailed sheet before it reached the app. The drawing was rolled
// back, no page was ever stored, and the user kept measuring against a blueprint that only
// existed in their browser.
//
// This pins the invariant: the proxy limit must be at least the application's own limit, so an
// oversized payload is refused by the DTOs (which explain the cap) and never silently by nginx.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** "50mb" / "50m" / "512k" → bytes. */
function toBytes(size) {
  const m = /^(\d+)\s*([kmg])?b?$/i.exec(size.trim());
  assert.ok(m, `unrecognised size: ${size}`);
  const unit = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[(m[2] || '').toLowerCase()] ?? 1;
  return Number(m[1]) * unit;
}

const expressLimit = (() => {
  const server = readFileSync(join(repoRoot, 'server', 'server.js'), 'utf8');
  const m = /express\.json\(\s*\{[^}]*limit:\s*'([^']+)'/.exec(server);
  assert.ok(m, 'could not read the express.json body limit from server.js');
  return toBytes(m[1]);
})();

for (const config of ['docs/nginx-production.conf', 'nginx.conf']) {
  test(`${config} accepts request bodies at least as large as the API does`, () => {
    const text = readFileSync(join(repoRoot, config), 'utf8');
    const m = /client_max_body_size\s+([^;]+);/.exec(text);
    assert.ok(m, `${config} must set client_max_body_size (nginx defaults to 1 MB)`);
    assert.ok(
      toBytes(m[1]) >= expressLimit,
      `${config} allows ${m[1]}, which is below the API's own limit — uploads would be rejected by the proxy`
    );
  });
}

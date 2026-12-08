// ASC 3D Takeoff — unload-safe save mechanism (fetch keepalive) tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepalivePut, setAccessToken, setCompanyId } from '../src/services/httpClient.js';

function withFetchStub(fn) {
  const calls = [];
  const orig = global.fetch;
  global.fetch = (url, opts) => {
    calls.push({ url, opts });
    return Promise.resolve({ ok: true });
  };
  try {
    return fn(calls);
  } finally {
    global.fetch = orig;
  }
}

test('keepalivePut sends an authenticated keepalive PUT for small payloads', () => {
  withFetchStub((calls) => {
    setAccessToken('tok123');
    setCompanyId('company-1');
    keepalivePut('/projects/p1/rooms', { drawingId: 'd1', rooms: [{ id: 'r1' }] });
    assert.equal(calls.length, 1);
    const { url, opts } = calls[0];
    assert.equal(url, '/api/projects/p1/rooms');
    assert.equal(opts.method, 'PUT');
    assert.equal(opts.keepalive, true); // survives page unload
    assert.equal(opts.credentials, 'include');
    assert.equal(opts.headers.Authorization, 'Bearer tok123'); // beacon can't do this — fetch can
    assert.equal(opts.headers['X-Company-Id'], 'company-1');
    assert.equal(opts.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(opts.body), { drawingId: 'd1', rooms: [{ id: 'r1' }] });
    setAccessToken(null);
    setCompanyId(null);
  });
});

test('keepalivePut falls back to a normal fetch (no keepalive) for oversized payloads', () => {
  withFetchStub((calls) => {
    // > 60KB body: keepalive bodies are capped by the spec, so it must NOT set keepalive
    // (a normal fetch still delivers while the page is alive — the common exit paths).
    const big = { drawingId: 'd1', rooms: [{ id: 'r1', blob: 'x'.repeat(70_000) }] };
    keepalivePut('/projects/p1/rooms', big);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].opts.keepalive, undefined);
    assert.equal(calls[0].opts.method, 'PUT');
  });
});

test('keepalivePut omits the auth header when there is no session token', () => {
  withFetchStub((calls) => {
    setAccessToken(null);
    keepalivePut('/projects/p1/scene', { drawingId: 'd1', camera: null });
    assert.equal(calls[0].opts.headers.Authorization, undefined);
  });
});

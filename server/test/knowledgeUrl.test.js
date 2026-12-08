// ASC 3D Takeoff — URL Knowledge Source: HTML extraction + SSRF guard + fetch/ingest.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractHtml,
  assertFetchableUrl,
  fetchAndExtractUrl,
  ExtractionError,
} from '../src/knowledge/extractors.js';

test('extractHtml keeps prose and drops scripts, styles and tags', async () => {
  const html = `
    <html><head><title>Roof Flashing Code</title><style>.x{color:red}</style></head>
    <body>
      <script>window.tracker = 1;</script>
      <h1>Part 3 — Flashing</h1>
      <p>Flashing must extend 150&nbsp;mm up the wall.</p>
      <ul><li>Use lead or coated steel.</li></ul>
    </body></html>`;
  const { text, metadata } = await extractHtml(Buffer.from(html, 'utf8'));

  assert.equal(metadata.title, 'Roof Flashing Code');
  assert.match(text, /Part 3 — Flashing/);
  assert.match(text, /Flashing must extend 150 mm up the wall\./);
  assert.match(text, /Use lead or coated steel\./);
  assert.doesNotMatch(text, /window\.tracker/, 'script content is removed');
  assert.doesNotMatch(text, /color:red/, 'style content is removed');
  assert.doesNotMatch(text, /</, 'no residual tags');
});

test('extractHtml fails loudly on a page with no readable text', async () => {
  await assert.rejects(
    () => extractHtml(Buffer.from('<html><body><script>1</script></body></html>', 'utf8')),
    (e) => e instanceof ExtractionError && e.code === 'KNOWLEDGE_HTML_EMPTY'
  );
});

test('assertFetchableUrl rejects private, loopback, link-local and non-http targets', () => {
  const bad = [
    'http://localhost/x',
    'http://127.0.0.1/x',
    'http://10.1.2.3/x',
    'http://192.168.0.1/x',
    'http://172.16.5.5/x',
    'http://169.254.169.254/latest/meta-data/', // cloud metadata
    'https://db.internal/secrets',
    'file:///etc/passwd',
    'ftp://example.com/x',
    'not-a-url',
  ];
  for (const url of bad) {
    assert.throws(() => assertFetchableUrl(url), (e) => e instanceof ExtractionError, `should reject ${url}`);
  }
});

test('assertFetchableUrl accepts a normal public https URL', () => {
  const parsed = assertFetchableUrl('https://example.gov/building-code/part-3');
  assert.equal(parsed.hostname, 'example.gov');
});

test('fetchAndExtractUrl reads a public page through an injected fetch', async () => {
  const fetchImpl = async () => ({
    ok: true,
    url: 'https://example.gov/code',
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
    arrayBuffer: async () =>
      Buffer.from('<title>Code</title><p>Membrane life is 25 years.</p>', 'utf8'),
  });

  const result = await fetchAndExtractUrl('https://example.gov/code', { fetchImpl });
  assert.equal(result.mime, 'text/html');
  assert.equal(result.uri, 'https://example.gov/code');
  assert.match(result.text, /Membrane life is 25 years\./);
  assert.equal(result.metadata.sourceUrl, 'https://example.gov/code');
});

test('fetchAndExtractUrl surfaces an HTTP error as an ExtractionError, never a silent empty', async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 403,
    url: 'https://example.gov/code',
    headers: { get: () => 'text/html' },
    arrayBuffer: async () => Buffer.from('', 'utf8'),
  });
  await assert.rejects(
    () => fetchAndExtractUrl('https://example.gov/code', { fetchImpl }),
    (e) => e instanceof ExtractionError && e.code === 'KNOWLEDGE_URL_HTTP_ERROR'
  );
});

test('fetchAndExtractUrl never even calls fetch for a private URL', async () => {
  let called = false;
  const fetchImpl = async () => {
    called = true;
    return { ok: true, headers: { get: () => 'text/html' }, arrayBuffer: async () => Buffer.from('x') };
  };
  await assert.rejects(
    () => fetchAndExtractUrl('http://169.254.169.254/latest/meta-data/', { fetchImpl }),
    (e) => e instanceof ExtractionError && e.code === 'KNOWLEDGE_URL_PRIVATE'
  );
  assert.equal(called, false, 'the guard runs before any network call');
});

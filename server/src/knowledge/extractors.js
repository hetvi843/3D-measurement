// ASC 3D Takeoff — knowledge extractors.
//
// Turning a SOURCE into TEXT. One function per input kind, one registry, and a hard rule: an
// extractor either produces the document's real text or it FAILS, loudly, with a reason the user
// can act on. It never returns a plausible-looking summary of a file it could not read.
//
// The knowledge repository is meant to be the single source of truth for what the platform knows.
// A silently-mangled extraction poisons that permanently: nobody re-reads a document that already
// says INDEXED. So a failure here marks the document FAILED, with its error, and it is visible in
// the UI until someone deals with it.

import { createHash } from 'crypto';

/**
 * PDF → text.
 *
 * `pdf-parse` is already a dependency of this server (it predates the AI subsystem), and it reads
 * the embedded TEXT LAYER — which is exactly right for a manual, a specification or a building
 * code: they are born-digital documents whose text is present, exact, and free to read.
 *
 * A SCANNED PDF has no text layer, and this returns empty. That is reported as a FAILED document
 * with a message saying so, rather than an empty INDEXED one that quietly contributes nothing to
 * every search for the rest of time. (Scanned-source OCR is a natural next step and the interface
 * accommodates it — but claiming it works before it does is exactly what this codebase must not
 * do.)
 */
export async function extractPdf(buffer) {
  // Imported lazily: pdf-parse reads a test fixture from disk at import time in some versions,
  // and a knowledge extractor must not be able to break server startup.
  const { default: pdfParse } = await import('pdf-parse');
  const parsed = await pdfParse(buffer);
  const text = String(parsed?.text || '').trim();

  if (text === '') {
    throw new ExtractionError(
      'This PDF has no text layer — it is a scan, or an image export. Its text cannot be read, ' +
        'so it has not been indexed. Re-export it from the source application, or supply a ' +
        'text-based version.',
      'KNOWLEDGE_PDF_NO_TEXT'
    );
  }

  return {
    text,
    metadata: {
      pages: parsed.numpages ?? null,
      info: parsed.info?.Title ? { title: parsed.info.Title } : null,
    },
  };
}

/** Plain text, Markdown, CSV — already text; only the encoding needs deciding. */
export async function extractText(buffer) {
  const text = buffer.toString('utf8').trim();
  if (text === '') throw new ExtractionError('The document is empty.', 'KNOWLEDGE_EMPTY');
  return { text, metadata: {} };
}

/**
 * HTML → readable text.
 *
 * A regulatory page (a building-code clause, a manufacturer's spec page) is born-digital text
 * wrapped in markup. We keep the text and drop the chrome: scripts, styles, comments and the tags
 * themselves. This is deliberately a plain-text reduction, not a rendering engine — it must never
 * fabricate or reorder content, only remove what is not prose. The `<title>` is kept as metadata.
 */
export async function extractHtml(buffer) {
  const html = buffer.toString('utf8');

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? decodeEntities(titleMatch[1]).trim() : null;

  const text = decodeEntities(
    html
      // Drop everything that is not prose: scripts, styles, head noise, comments.
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<head[\s\S]*?<\/head>/gi, ' ')
      // Block-level tags become line breaks so paragraphs and list items stay separated.
      .replace(/<\/(p|div|section|article|li|tr|h[1-6]|br|ul|ol|table|header|footer)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      // Everything else is an inline tag — strip it, keep its text.
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();

  if (text === '') {
    throw new ExtractionError(
      'This page had no readable text once its markup was removed — it may be an app that renders ' +
        'its content with JavaScript, or a page behind a login. Supply a text or PDF version instead.',
      'KNOWLEDGE_HTML_EMPTY'
    );
  }

  return { text, metadata: title ? { title } : {} };
}

const EXTRACTORS = {
  'application/pdf': extractPdf,
  'text/plain': extractText,
  'text/markdown': extractText,
  'text/csv': extractText,
  'application/json': extractText,
  'text/html': extractHtml,
  'application/xhtml+xml': extractHtml,
};

export const SUPPORTED_MIMES = Object.keys(EXTRACTORS);

/**
 * Extract one document's text.
 *
 * @param {Buffer} buffer
 * @param {string} mime
 * @returns {Promise<{ text: string, metadata: object }>}
 */
export async function extract(buffer, mime) {
  const extractor = EXTRACTORS[normalizeMime(mime)];
  if (!extractor) {
    throw new ExtractionError(
      `Documents of type "${mime}" cannot be read yet. Supported: ${SUPPORTED_MIMES.join(', ')}.`,
      'KNOWLEDGE_MIME_UNSUPPORTED'
    );
  }
  return extractor(buffer);
}

/**
 * Fetch a web page (or a PDF/text URL) and extract its text — the URL Knowledge Source.
 *
 * This runs on the SERVER, so it is a Server-Side Request Forgery surface: without guards an
 * administrator's URL could be pointed at the cloud metadata endpoint or an internal service.
 * So: only http/https, and no private / loopback / link-local hosts. The mime is taken from the
 * response's Content-Type and routed to the SAME extractors an upload uses — one HTML page, one
 * PDF, one text file, read identically whether it arrived by upload or by URL.
 *
 * @param {string} url
 * @param {{ fetchImpl?: function, maxBytes?: number, timeoutMs?: number }} [opts]
 * @returns {Promise<{ text: string, metadata: object, mime: string, uri: string }>}
 */
export async function fetchAndExtractUrl(url, opts = {}) {
  const { fetchImpl = globalThis.fetch, maxBytes = 10_000_000, timeoutMs = 30_000 } = opts;
  const target = assertFetchableUrl(url);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(target.href, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        // Some sites serve a bare 403 to an unknown agent; identify as a normal browser.
        'User-Agent': 'Mozilla/5.0 (compatible; ASC-3D-Takeoff-Knowledge/1.0)',
        Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.8',
      },
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new ExtractionError(`The page at ${target.href} did not respond within ${timeoutMs / 1000}s.`, 'KNOWLEDGE_URL_TIMEOUT');
    }
    throw new ExtractionError(`Could not reach ${target.href}: ${error.message}`, 'KNOWLEDGE_URL_UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }

  // A redirect could land on a private host — re-check the final URL.
  if (response.url) assertFetchableUrl(response.url);

  if (!response.ok) {
    throw new ExtractionError(
      `${target.href} returned HTTP ${response.status}. The page may require a login, or no longer exist.`,
      'KNOWLEDGE_URL_HTTP_ERROR'
    );
  }

  const mime = normalizeMime(response.headers.get('content-type') || 'text/html');
  if (!EXTRACTORS[mime]) {
    throw new ExtractionError(
      `That URL served "${mime}", which cannot be read as knowledge. Supported: ${SUPPORTED_MIMES.join(', ')}.`,
      'KNOWLEDGE_URL_UNSUPPORTED'
    );
  }

  const buffer = await readCapped(response, maxBytes);
  const extracted = await EXTRACTORS[mime](buffer);
  return {
    ...extracted,
    mime,
    uri: response.url || target.href,
    metadata: { ...extracted.metadata, sourceUrl: response.url || target.href },
  };
}

/** Reject anything that is not a plainly public http(s) URL. Returns the parsed URL. */
export function assertFetchableUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url).trim());
  } catch {
    throw new ExtractionError('That is not a valid URL.', 'KNOWLEDGE_URL_INVALID');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ExtractionError('Only http and https URLs can be added.', 'KNOWLEDGE_URL_SCHEME');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateHost(host)) {
    throw new ExtractionError(
      'That URL points at a private or internal address, which cannot be fetched for security reasons.',
      'KNOWLEDGE_URL_PRIVATE'
    );
  }
  return parsed;
}

/** Loopback, link-local and RFC-1918 literals, plus obvious internal names. Blocks the SSRF cases. */
function isPrivateHost(host) {
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    return true;
  }
  // IPv6 loopback / unique-local / link-local.
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 127 || a === 10 || a === 0) return true; // loopback, private, "this host"
  if (a === 169 && b === 254) return true; // link-local (incl. cloud metadata 169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  return false;
}

/** Read a response body but refuse to buffer more than `maxBytes`. */
async function readCapped(response, maxBytes) {
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length > maxBytes) {
    throw new ExtractionError(
      `That page is larger than the ${Math.round(maxBytes / 1_000_000)} MB limit for URL sources.`,
      'KNOWLEDGE_URL_TOO_LARGE'
    );
  }
  return buf;
}

/** The handful of HTML entities that actually appear in prose. Not a full table by design. */
function decodeEntities(text) {
  return String(text)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–');
}

export class ExtractionError extends Error {
  constructor(message, code = 'KNOWLEDGE_EXTRACTION_FAILED') {
    super(message);
    this.name = 'ExtractionError';
    this.code = code;
  }
}

/** The content hash. Two ingests of the same bytes are ONE document — never two. */
export const checksumOf = (text) => createHash('sha256').update(String(text), 'utf8').digest('hex');

const normalizeMime = (mime) => String(mime || '').split(';')[0].trim().toLowerCase();

export default { extract, fetchAndExtractUrl, checksumOf, SUPPORTED_MIMES, ExtractionError };

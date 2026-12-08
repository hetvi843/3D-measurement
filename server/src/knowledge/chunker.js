// ASC 3D Takeoff — document chunking.
//
// Retrieval works on PASSAGES, not documents. A 200-page manufacturer manual is one document and
// a hopeless retrieval unit: it matches every query and answers none. It is also far too big to
// put in a prompt. So a document is split into overlapping passages, and the passage is what
// search ranks, what an answer cites, and what an embedding will later be attached to.
//
// The rules, in order of priority:
//
//   1. NEVER SPLIT MID-SENTENCE. A chunk that ends "...the membrane must be replaced every" is
//      worse than useless — retrieved on its own it says the opposite of what the document says.
//      Boundaries are chosen at paragraph breaks first, then sentence ends, and only then
//      (for text with neither, like a table dump) at a hard character limit.
//   2. OVERLAP. A fact that straddles a boundary is otherwise findable in neither half. The
//      overlap is a whole sentence, not a fixed number of characters cut mid-word.
//   3. KEEP THE HEADING. A passage from under "Section 7 — Roof Coverings" means something
//      different from the same words with no heading, and a retrieved chunk has no other way to
//      know where it came from.
//
// Deliberately model-free: chunking a building code should not require an API key, and the same
// chunks must come out today (lexical search) as tomorrow (embeddings).

// Sized for retrieval, not for a context window: big enough to carry a complete thought, small
// enough that a handful of them fit in a prompt alongside everything else.
const DEFAULTS = {
  maxChars: 1200,
  minChars: 200,
  overlapSentences: 1,
};

/**
 * Split a document's plain text into retrievable chunks.
 *
 * @param {string} text
 * @param {object} [options]
 * @returns {Array<{ ordinal, text, tokens, locator }>}
 */
export function chunkText(text, options = {}) {
  const { maxChars, minChars, overlapSentences } = { ...DEFAULTS, ...options };
  const clean = normalize(text);
  if (clean === '') return [];

  const chunks = [];
  let heading = null;
  let buffer = [];
  let bufferChars = 0;
  let offset = 0;
  let chunkStart = 0;

  const flush = (endOffset) => {
    if (buffer.length === 0) return;
    const body = buffer.join(' ').trim();
    if (body === '') {
      buffer = [];
      bufferChars = 0;
      return;
    }

    chunks.push({
      ordinal: chunks.length,
      // The heading is prepended, not stored separately: it has to travel with the passage into
      // the prompt, or the model reads "replace every 20 years" with no idea what "it" is.
      text: heading ? `${heading}\n${body}` : body,
      tokens: estimateTokens(body),
      locator: { start: chunkStart, end: endOffset, heading },
    });

    // Carry the last sentence(s) forward so a fact spanning the boundary is still findable.
    const carry = buffer.slice(-overlapSentences);
    buffer = overlapSentences > 0 ? carry : [];
    bufferChars = buffer.join(' ').length;
    chunkStart = endOffset - bufferChars;
  };

  for (const block of clean.split(/\n{2,}/)) {
    const trimmed = block.trim();
    if (trimmed === '') {
      offset += block.length + 2;
      continue;
    }

    if (isHeading(trimmed)) {
      // A new section: close the current chunk rather than letting it bleed across the boundary.
      flush(offset);
      buffer = [];
      bufferChars = 0;
      heading = trimmed;
      chunkStart = offset;
      offset += block.length + 2;
      continue;
    }

    for (const sentence of splitSentences(trimmed)) {
      // A single sentence longer than the whole budget (a table row, a run-on spec line) is not
      // splittable at a sentence boundary, so it is taken whole rather than cut mid-word.
      if (bufferChars + sentence.length > maxChars && bufferChars >= minChars) {
        flush(offset);
      }
      buffer.push(sentence);
      bufferChars += sentence.length + 1;
    }
    offset += block.length + 2;
  }

  flush(clean.length);
  return chunks;
}

/** A cheap, honest token estimate. ~4 characters per token holds well enough for budgeting. */
export const estimateTokens = (text) => Math.ceil(String(text || '').length / 4);

// --- helpers ----------------------------------------------------------------

function normalize(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    // Collapse runs of blank lines to exactly one blank line: a paragraph break is a signal, and
    // a PDF text extraction is full of them.
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Does this block read like a heading?
 *
 * A heading is a SHORT block, standing alone between blank lines, that does not end in sentence
 * punctuation. That is the signal that actually survives PDF text extraction — trying to be
 * cleverer than that (matching "7.2", or Title Case, or ALL CAPS) fails on the first document
 * that writes "Section 7 — Roof Coverings", which is most of them.
 *
 * The failure modes are asymmetric, which is why this is permissive: missing a heading costs a
 * chunk its label, while mistaking a SENTENCE for one would staple that sentence to the top of
 * every passage below it. Requiring no terminal punctuation is what rules the second one out.
 */
export function isHeading(block) {
  if (block.length > 90 || block.includes('\n')) return false;
  if (/[.!?;,:]$/.test(block)) return false;
  if (!/[A-Za-z]/.test(block)) return false; // a bare number is a page number, not a heading
  // A heading is a label, not a clause. Twelve words is a generous ceiling for one.
  return block.split(/\s+/).length <= 12;
}

/**
 * Sentence splitting that survives a technical document: "12.5 mm", "Fig. 3", "approx. 20 years"
 * and "e.g." must not end a sentence, or the chunks come apart into fragments.
 */
export function splitSentences(text) {
  const ABBREVIATIONS = /\b(?:e\.g|i\.e|etc|approx|fig|no|vs|min|max|ref|mm|cm|ft|in|St|Mr|Mrs|Dr)\.$/i;

  const out = [];
  let current = '';

  for (const piece of text.split(/(?<=[.!?])\s+/)) {
    current = current ? `${current} ${piece}` : piece;
    // A decimal ("12.5") or a known abbreviation is not a sentence end — keep accumulating.
    const endsMidNumber = /\d\.$/.test(current);
    if (ABBREVIATIONS.test(current) || endsMidNumber) continue;
    out.push(current.trim());
    current = '';
  }
  if (current.trim() !== '') out.push(current.trim());

  return out.filter(Boolean);
}

export default chunkText;

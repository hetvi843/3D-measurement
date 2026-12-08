// ASC 3D Takeoff — legend row parser (TASK 4).
//
// Recovers `abbreviation → meaning` pairs from OCR text blocks. This is deterministic parsing
// of evidence that is actually on the page — it is the reason legend detection works today
// with no AI credentials, and it is also the fallback/cross-check when a live model IS
// configured (a model's guess that contradicts a clean inline row is a red flag worth showing).
//
// Legends appear in two layouts, and both are handled:
//
//   inline      one block already contains both halves
//               "SL = Strata Lot"   "B — Balcony"   "AM : Amenity"   "P   PARKING"
//
//   two-column  the abbreviation and the meaning are SEPARATE OCR blocks on the same visual
//               row — by far the most common real-world legend, and the case a naive regex
//               over concatenated text silently misses
//                   ┌────┬──────────────┐
//                   │ SL │ Strata Lot   │
//                   │ B  │ Balcony      │
//
// Nothing about any particular drawing is hardcoded. "SL", "B", "AM", "ELEC", "P" are not
// known to this code — they are whatever the page happens to say. The project's Knowledge file
// (TASK 5) is what gives a token meaning, and the user always approves it (TASK 6).

// An abbreviation: short, and dominated by capitals/digits. Deliberately permissive about the
// exact characters (drawings use "SL", "B", "ELEC", "P1", "A/C", "M&E") but strict about
// length and case, because that is what actually separates a legend key from prose.
const ABBREVIATION_RE = /^[A-Z][A-Z0-9./&-]{0,7}$/;

// Inline separators, longest first so "=" inside "==" can't half-match.
const SEPARATORS = ['===', '==', '=', '—', '–', ':', '-', '⇒', '=>', '›', '>'];

// A meaning must read like a phrase, not like another key or a dimension.
const MEANING_RE = /[A-Za-z]{3}/;

/**
 * True when a string is ONLY a key — i.e. the "meaning" column is really a second key column.
 *
 * Length is the signal that works, not case: legends routinely print the meaning in capitals
 * ("P    PARKING"), so testing "is it uppercase?" would throw away half the real rows. A key is
 * SHORT and has no spaces; a meaning is a word or a phrase.
 */
function looksLikeKeyOnly(text) {
  const value = String(text || '').trim();
  if (value === '' || /\s/.test(value)) return false; // a phrase is never a key
  const compact = value.replace(/[^A-Za-z0-9]/g, '');
  return compact.length <= 4 && compact === compact.toUpperCase();
}

// A legend is a TABLE, and a table has a shape: several rows, one under another, whose key column
// starts at the same x. These two constants are what separate a real legend from two words that
// happen to sit near each other somewhere on a large sheet.
//
// THE ORPHAN-ENTRY BUG THIS FIXES. The two-column pass used to run over EVERY text block on the
// page whenever no legend region was marked. On a real drawing that means the title block, the
// revision table, the general notes and every dimension callout get grouped into "rows" — and any
// short capitalised token that happens to sit to the left of a phrase becomes a legend entry.
// That is where entries like "A → REVISION DESCRIPTION", or a key with no meaning at all, came
// from: they were never on the drawing's legend, because the parser was not looking at a legend.
// It was looking at the whole sheet.
//
// Now a two-column entry must belong to a COLUMN OF ENTRIES — a cluster of at least
// MIN_CLUSTER_ROWS rows whose keys are left-aligned within KEY_COLUMN_TOLERANCE of each other.
// One stray pair is not a legend, and is not reported as one.
const MIN_CLUSTER_ROWS = 3;
const KEY_COLUMN_TOLERANCE = 0.02; // fraction of the page width

// POSITIVELY identify the legend by its own heading, so detection targets the ACTUAL legend
// instead of scanning the whole sheet. A block that is just this word (a heading, not a sentence)
// marks where the legend is; parsing is then scoped to the column beneath it.
const LEGEND_HEADING_RE = /^(legend|key|keys|symbols?|abbreviations?|legend\s*(&|and)\s*notes?|notes?\s*(&|and)\s*legend)\s*:?\s*$/i;

// The tables that are NOT legends and whose short-code-then-phrase rows are the classic source of
// false entries. A block that IS one of these headings marks a band to keep OUT of legend
// detection — a revision table's "A → Issued for construction" is not "A = Amenity".
const EXCLUDE_HEADING_RE =
  /\b(revisions?|rev\.?|issued?|amendments?|drawing\s*(list|schedule|register|index)|(door|window|room|finish)\s*schedule|drawn|checked|approved|title|scale|dwg\.?\s*(no|number)|sheet\s*(no|number)|project\s*(no|number)|client)\b/i;

/**
 * @param {Array<{ id, text, confidence, bbox:{x,y,width,height}, pageNumber? }>} blocks OCR blocks
 * @param {object} [options]
 * @param {{x,y,width,height}|null} [options.region] the marked legend area. When present, the user
 *   has TOLD us where the legend is, so the structural evidence requirement is relaxed — a
 *   two-row legend inside a region the user drew is a legend.
 * @param {number} [options.rowTolerance] how close two blocks' vertical centres must be to be
 *   on the same row, as a fraction of the page height
 * @returns {Array<{ abbreviation, meaning, confidence, location, pageNumber, sourceText, layout }>}
 */
export function parseLegendRows(blocks, options = {}) {
  const { rowTolerance = 0.012 } = options;

  // WHERE the legend is. The user's marked box wins; otherwise we detect it from a "LEGEND"
  // heading on the page. This is what turns "scan every page as a legend" into "read the actual
  // legend region" — a page with no marked region and no legend heading falls through to the
  // structural pass, which still requires a real aligned table (and never a lone pair).
  const region = options.region || detectLegendRegion(blocks);

  // Bands we must NOT read a legend out of: the revision table, the title block, a drawing/door
  // schedule. Only auto-derived on an UNMARKED sheet — a box the user drew is trusted as-is.
  const excludeRegions =
    options.excludeRegions ?? (options.region ? [] : findExcludeRegions(blocks));
  const excluded = (block) => excludeRegions.some((rect) => blockInRegion(block, rect));

  const candidates = (blocks || [])
    .filter((block) => typeof block?.text === 'string' && block.text.trim() !== '')
    .filter((block) => (region ? blockInRegion(block, region) : true))
    .filter((block) => !excluded(block));

  const entries = [];
  const consumed = new Set();

  // --- inline rows ---------------------------------------------------------
  // "SL = Strata Lot" is self-evidencing: the page itself spells the mapping out, in one block,
  // with a separator. It needs no structural corroboration and is accepted anywhere on the sheet.
  for (const block of candidates) {
    const parsed = parseInlineRow(block.text);
    if (!parsed) continue;
    consumed.add(block.id);
    entries.push({
      abbreviation: parsed.abbreviation,
      meaning: parsed.meaning,
      confidence: score(block.confidence, 0.9),
      location: block.bbox ?? null,
      pageNumber: block.pageNumber ?? null,
      sourceText: block.text.trim(),
      layout: 'inline',
    });
  }

  // --- two-column rows -----------------------------------------------------
  const remaining = candidates.filter((block) => !consumed.has(block.id) && block.bbox);
  const pairs = [];

  for (const row of groupIntoRows(remaining, rowTolerance)) {
    if (row.length < 2) continue;
    const [key, ...rest] = row; // groupIntoRows sorts each row left → right
    const abbreviation = normalizeAbbreviation(key.text);
    if (!abbreviation || !ABBREVIATION_RE.test(abbreviation)) continue;

    const meaning = cleanMeaning(rest.map((block) => block.text).join(' '));
    if (meaning === '') continue; // no second column at all — not even structurally a row

    pairs.push({
      abbreviation,
      meaning,
      // Whether this row's second column is a MEANING, as opposed to a dimension, a scale, or
      // another key. Checked AFTER clustering, not before: a legend with one junk row in it is
      // still a legend, and dropping the junk row first would shrink the table below the
      // evidence threshold and take the good rows down with it.
      usable: isUsableMeaning(meaning),
      keyX: key.bbox.x,
      confidence: score(Math.min(key.confidence ?? 1, ...rest.map((b) => b.confidence ?? 1)), 0.75),
      location: unionBounds([key, ...rest].map((b) => b.bbox)),
      pageNumber: key.pageNumber ?? null,
      sourceText: `${key.text.trim()} ${meaning}`,
      layout: 'two-column',
    });
  }

  // The structural gate.
  //
  // Inside a region the user MARKED, one row is enough: they drew a box around the legend and
  // said "this is it" — demanding corroborating structure would be second-guessing them.
  //
  // Anywhere else, a pair must belong to an aligned COLUMN of pairs. A lone key-and-phrase on an
  // open sheet is a title-block field, a revision note or a coincidence — not a legend row — and
  // it is dropped rather than shown to the user as an orphan to adjudicate.
  const minRows = region ? 1 : MIN_CLUSTER_ROWS;
  for (const cluster of clusterByKeyColumn(pairs)) {
    // The TABLE has to be big enough to be a table…
    if (cluster.length < minRows) continue;
    // …and then each of its rows has to actually say something.
    for (const pair of cluster) {
      if (!pair.usable) continue;
      const { keyX, usable, ...entry } = pair;
      void keyX;
      void usable;
      entries.push(entry);
    }
  }

  return dedupeByAbbreviation(entries);
}

/**
 * Group candidate pairs into legend TABLES by the x of their key column.
 *
 * A legend's keys are left-aligned under one another. Two pairs whose keys start at completely
 * different x positions are, structurally, not rows of the same table — even if they happen to
 * sit on a page together.
 */
export function clusterByKeyColumn(pairs, tolerance = KEY_COLUMN_TOLERANCE) {
  const clusters = [];
  for (const pair of [...pairs].sort((a, b) => a.keyX - b.keyX)) {
    const cluster = clusters.find((c) => Math.abs(c.x - pair.keyX) <= tolerance);
    if (cluster) {
      cluster.rows.push(pair);
      // Track the running mean so a slowly-drifting column doesn't split in two.
      cluster.x = cluster.rows.reduce((sum, row) => sum + row.keyX, 0) / cluster.rows.length;
    } else {
      clusters.push({ x: pair.keyX, rows: [pair] });
    }
  }
  return clusters.map((cluster) => cluster.rows);
}

/**
 * Is this a MEANING, or is it noise that happens to sit in the second column?
 *
 * The second half of the orphan problem: entries that were structurally fine but semantically
 * empty — a key mapped to "", to "1:100", to "150mm", to a sheet number. An entry the user cannot
 * act on is not knowledge, and showing it to them to approve or delete is just work we created.
 * These are dropped at the parser, so they are never suggested in the first place.
 */
export function isUsableMeaning(meaning) {
  const value = String(meaning || '').trim();
  if (value === '') return false; // empty — never a legend row
  if (!MEANING_RE.test(value)) return false; // no word in it at all
  if (looksLikeKeyOnly(value)) return false; // a second KEY column, not a meaning
  // A dimension, a scale, a date, a sheet number: numbers with a unit or a separator, and nothing
  // else. These litter a drawing and none of them means anything as a legend entry.
  if (/^[\d\s.,:/x×-]*\d[\d\s.,:/x×-]*(mm|cm|m|m2|m²|ft|in|sq|%)?$/i.test(value)) return false;
  return true;
}

/** "SL = Strata Lot" → { abbreviation: 'SL', meaning: 'Strata Lot' }. */
export function parseInlineRow(text) {
  const line = String(text || '').trim();
  if (!line) return null;

  for (const separator of SEPARATORS) {
    const index = line.indexOf(separator);
    if (index <= 0) continue;
    const abbreviation = normalizeAbbreviation(line.slice(0, index));
    const meaning = cleanMeaning(line.slice(index + separator.length));
    if (!abbreviation || !ABBREVIATION_RE.test(abbreviation)) continue;
    // "Strata Lot" on the right — not a second key, not a dimension, not empty.
    if (!isUsableMeaning(meaning)) continue;
    return { abbreviation, meaning };
  }

  // Whitespace-separated: "P   PARKING". Requires a real gap so a phrase like
  // "AREA SCHEDULE" isn't read as A → REA SCHEDULE.
  const gap = /^([A-Z][A-Z0-9./&-]{0,7})\s{2,}(.+)$/.exec(line);
  if (gap) {
    const abbreviation = normalizeAbbreviation(gap[1]);
    const meaning = cleanMeaning(gap[2]);
    if (abbreviation && isUsableMeaning(meaning)) {
      return { abbreviation, meaning };
    }
  }

  return null;
}

/**
 * An abbreviation is a SINGLE token. Internal whitespace is COLLAPSED, not removed — removing
 * it would turn a title-block field like "Drawn by: J. Smith" into the abbreviation "DRAWNBY",
 * which then looks like a perfectly good 7-character key and lands a junk row in the legend.
 * Keeping the space means ABBREVIATION_RE (which admits no whitespace) rejects it, as it should.
 */
export function normalizeAbbreviation(text) {
  return String(text || '')
    .trim()
    .replace(/[()[\]{}·•*"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function cleanMeaning(text) {
  return String(text || '')
    .trim()
    .replace(/^[\s=:—–\-›>]+/, '')
    .replace(/[\s.,;]+$/, '')
    .replace(/\s{2,}/g, ' ');
}

/**
 * Group blocks into visual rows by the vertical centre of their bounding boxes, then sort each
 * row left → right. This is what makes a two-column legend table readable.
 */
export function groupIntoRows(blocks, tolerance) {
  const withCentre = blocks
    .filter((block) => block.bbox)
    .map((block) => ({ block, cy: block.bbox.y + block.bbox.height / 2 }))
    .sort((a, b) => a.cy - b.cy);

  const rows = [];
  let current = [];
  let anchor = null;

  for (const { block, cy } of withCentre) {
    if (anchor === null || Math.abs(cy - anchor) <= tolerance) {
      if (anchor === null) anchor = cy;
      current.push(block);
    } else {
      rows.push(current);
      current = [block];
      anchor = cy;
    }
  }
  if (current.length) rows.push(current);

  return rows.map((row) => [...row].sort((a, b) => a.bbox.x - b.bbox.x));
}

// Confidence = how sure OCR was about the characters × how strong the layout evidence is.
function score(ocrConfidence, patternWeight) {
  const ocr = Number.isFinite(ocrConfidence) ? Math.min(1, Math.max(0, ocrConfidence)) : 0.8;
  return Math.round(ocr * patternWeight * 100) / 100;
}

// Same abbreviation twice (e.g. it appears in the legend AND in a note) → keep the strongest.
function dedupeByAbbreviation(entries) {
  const best = new Map();
  for (const entry of entries) {
    const existing = best.get(entry.abbreviation);
    if (!existing || entry.confidence > existing.confidence) best.set(entry.abbreviation, entry);
  }
  return [...best.values()].sort((a, b) => a.abbreviation.localeCompare(b.abbreviation));
}

/**
 * Find the legend's own region from its heading — the "detect the actual legend" step. A legend
 * is listed BELOW a "LEGEND"/"KEY"/"ABBREVIATIONS" heading, roughly in its column, so the region
 * is a band from the heading downward. Returns null when the sheet has no such heading, which is
 * the signal to fall back to structural detection rather than to scan the page.
 */
export function detectLegendRegion(blocks) {
  const heading = (blocks || []).find(
    (block) => block?.bbox && LEGEND_HEADING_RE.test(String(block.text || '').trim())
  );
  if (!heading) return null;
  return {
    x: Math.max(0, heading.bbox.x - 0.03),
    y: heading.bbox.y - 0.005,
    width: Math.min(0.45, Math.max(0.25, heading.bbox.width + 0.3)),
    height: 0.55,
  };
}

/**
 * Bands that are NOT the legend — the revision table, the title block, a schedule. Each is a
 * header keyword ("REVISION", "DRAWING SCHEDULE", "DRAWN BY") plus the rows it heads. Legend rows
 * that fall inside one are dropped, which is how a revision table's "A → Issued for construction"
 * stops becoming the legend entry "A = Issued for construction".
 */
export function findExcludeRegions(blocks) {
  const regions = [];
  for (const block of blocks || []) {
    if (!block?.bbox) continue;
    const text = String(block.text || '').trim();
    if (text.length > 40 || !EXCLUDE_HEADING_RE.test(text)) continue;
    // A header sits atop its table, so the band runs from just above the header downward.
    regions.push({
      x: Math.max(0, block.bbox.x - 0.05),
      y: Math.max(0, block.bbox.y - 0.02),
      width: Math.min(0.6, block.bbox.width + 0.4),
      height: 0.35,
    });
  }
  return regions;
}

function blockInRegion(block, region) {
  if (!block.bbox) return false;
  const cx = block.bbox.x + block.bbox.width / 2;
  const cy = block.bbox.y + block.bbox.height / 2;
  return (
    cx >= region.x &&
    cx <= region.x + region.width &&
    cy >= region.y &&
    cy <= region.y + region.height
  );
}

function unionBounds(boxes) {
  const valid = boxes.filter(Boolean);
  if (valid.length === 0) return null;
  const minX = Math.min(...valid.map((b) => b.x));
  const minY = Math.min(...valid.map((b) => b.y));
  const maxX = Math.max(...valid.map((b) => b.x + b.width));
  const maxY = Math.max(...valid.map((b) => b.y + b.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export default parseLegendRows;

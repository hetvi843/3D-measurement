// ASC 3D Takeoff — Knowledge.md ⇄ Knowledge.json (TASK 5).
//
// The brief asks for "Knowledge.md or Knowledge.json". The answer is both, from ONE source of
// truth: JSON is the canonical stored form (it is queryable, versionable and validated), and
// Markdown is the human face of it — what the user reads, edits, pastes into a handover doc,
// and commits alongside a job.
//
// The round-trip is lossless for everything a human can see and edit: render(parse(md)) === md
// for any document this module produced. Machine-only detail that has no place in a document a
// human maintains (a legend row's pixel location, the AI's confidence in it) survives because
// the service merges a parsed edit ONTO the stored JSON rather than replacing it — a user
// editing the Markdown changes the meanings and the rules, and does not silently discard the
// provenance behind them.
//
// Format (stable — the parser is written against exactly this):
//
//   # Project Knowledge
//   ## Legend
//   | Abbreviation | Meaning | Building Element | Status |
//   | --- | --- | --- | --- |
//   | SL | Strata Lot | apartment | approved |
//   ## Rules
//   - [ignore] Ignore north arrows.
//   - [prefer] Use the external perimeter.
//   ## Notes
//   free text

import { parseKnowledge } from './knowledgeSchema.js';

const HEADING = {
  legend: '## Legend',
  rules: '## Rules',
  notes: '## Notes',
};

// A meaning may legitimately contain a pipe ("Lot | Unit") or a newline from a paste. Either
// would break the Markdown table and, on the way back in, silently split one entry into two.
function escapeCell(value) {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

/** JSON → Markdown. */
export function renderKnowledgeMarkdown(knowledge, { projectName = null } = {}) {
  const doc = parseKnowledge(knowledge);
  const lines = ['# Project Knowledge'];

  if (projectName) lines.push('', `Project: **${projectName}**`);
  lines.push(
    '',
    'This file is the project’s memory. The AI reads it before every analysis, and the ' +
      'classifier applies it before it applies anything else. It is per-project — edit it freely.',
    ''
  );

  // --- Legend --------------------------------------------------------------
  lines.push(HEADING.legend, '');
  if (doc.legend.length === 0) {
    lines.push('_No legend entries yet. Run an analysis to detect them, or add them by hand._', '');
  } else {
    lines.push('| Abbreviation | Meaning | Building Element | Status |');
    lines.push('| --- | --- | --- | --- |');
    for (const entry of doc.legend) {
      lines.push(
        `| ${escapeCell(entry.abbreviation)} | ${escapeCell(entry.meaning)} | ` +
          `${escapeCell(entry.buildingElementTypeCode || '')} | ` +
          `${entry.approved === false ? 'pending' : 'approved'} |`
      );
    }
    lines.push('');
  }

  // --- Rules ---------------------------------------------------------------
  lines.push(HEADING.rules, '');
  if (doc.rules.length === 0) {
    lines.push('_No rules._', '');
  } else {
    for (const rule of doc.rules) {
      const state = rule.enabled === false ? ' _(disabled)_' : '';
      lines.push(`- [${rule.kind}] ${rule.text}${state}`);
    }
    lines.push('');
  }

  // --- Notes ---------------------------------------------------------------
  lines.push(HEADING.notes, '');
  lines.push(doc.notes?.trim() ? doc.notes.trim() : '_None._');
  lines.push('');

  return lines.join('\n');
}

/**
 * Markdown → JSON. Tolerant of the things people actually do when editing by hand: extra
 * blank lines, missing sections, a hyphen list instead of a table, a missing `[kind]` tag.
 */
export function parseKnowledgeMarkdown(markdown) {
  const text = String(markdown || '');
  const sections = splitSections(text);

  return parseKnowledge({
    legend: parseLegendSection(sections.legend || ''),
    rules: parseRulesSection(sections.rules || ''),
    notes: cleanNotes(sections.notes || ''),
  });
}

// --- section splitting ------------------------------------------------------

function splitSections(text) {
  const out = {};
  let current = null;
  const buffer = [];

  const flush = () => {
    if (current) out[current] = buffer.join('\n');
    buffer.length = 0;
  };

  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      flush();
      current = heading[1].trim().toLowerCase();
      continue;
    }
    if (current) buffer.push(line);
  }
  flush();
  return out;
}

// --- legend -----------------------------------------------------------------

function parseLegendSection(section) {
  const entries = [];

  for (const rawLine of section.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('_')) continue;

    if (line.startsWith('|')) {
      // Split on unescaped pipes only, then unescape — so a meaning containing "|" survives the
      // round-trip instead of being torn into two columns.
      const cells = line
        .split(/(?<!\\)\|/)
        .slice(1, -1)
        .map((cell) => cell.replace(/\\\|/g, '|').trim());
      if (cells.length < 2) continue;
      // Skip the header and the separator rows.
      if (/^-{2,}$/.test(cells[0]) || /^abbreviation$/i.test(cells[0])) continue;

      const [abbreviation, meaning, elementCode = '', status = ''] = cells;
      if (!abbreviation || !meaning) continue;

      entries.push({
        abbreviation,
        meaning,
        buildingElementTypeCode: elementCode || null,
        approved: !/pending/i.test(status),
        // Hand-edited by a human → certain, and owned by the user.
        confidence: 1,
        source: 'user',
      });
      continue;
    }

    // Also accept a plain list: "- SL = Strata Lot" or "- SL: Strata Lot".
    const listItem = /^[-*]\s+(.+)$/.exec(line);
    if (listItem) {
      const pair = /^(.+?)\s*[=:—–-]\s*(.+)$/.exec(listItem[1]);
      if (pair) {
        entries.push({
          abbreviation: pair[1].trim(),
          meaning: pair[2].trim(),
          confidence: 1,
          source: 'user',
          approved: true,
        });
      }
    }
  }

  return entries;
}

// --- rules ------------------------------------------------------------------

function parseRulesSection(section) {
  const rules = [];
  let index = 0;

  for (const rawLine of section.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('_')) continue;

    const listItem = /^[-*]\s+(.+)$/.exec(line);
    if (!listItem) continue;

    let body = listItem[1].trim();

    // A trailing "_(disabled)_" marker turns a rule off without deleting it.
    let enabled = true;
    const disabled = /\s*_\(disabled\)_\s*$/i.exec(body);
    if (disabled) {
      enabled = false;
      body = body.slice(0, disabled.index).trim();
    }

    // A leading "[kind]" tag. Untagged rules are notes — the model is told to honour them,
    // and nothing acts on them mechanically, which is the safe default.
    let kind = 'note';
    const tagged = /^\[(\w+)\]\s*(.+)$/.exec(body);
    if (tagged) {
      const candidate = tagged[1].toLowerCase();
      if (['ignore', 'prefer', 'map', 'note'].includes(candidate)) {
        kind = candidate;
        body = tagged[2].trim();
      }
    }

    if (!body) continue;
    rules.push({ id: `rule-${++index}`, kind, text: body, enabled });
  }

  return rules;
}

function cleanNotes(section) {
  const text = section.trim();
  if (!text || text === '_None._') return '';
  return text;
}

export default renderKnowledgeMarkdown;

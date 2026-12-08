// ASC 3D Takeoff — Reserve Fund spreadsheet parser.
//
// Clients arrive with an existing Reserve Fund / Capital Asset Planning spreadsheet and want it to
// BECOME the plan. Those spreadsheets have no fixed layout: the years may run across the top or
// down the side, the categories are whatever that consultant used, and income and expense live in
// whatever sections they drew. So this parser is DYNAMIC — it detects the structure rather than
// assuming one — and it is deliberately layout-agnostic:
//
//   • The HEADER is the row with the most year-like cells (1900–2100). Years across the top is by
//     far the common case; that is what we read.
//   • The LABEL column is the first column that is mostly text in the data rows.
//   • Each remaining data row becomes a CATEGORY with a value per year.
//   • Each category is classified income / expense / other from its own words and from the section
//     heading above it (a bare "INCOME" row with no numbers sets the context for the rows under it).
//   • "Total…" rows are recognised and kept aside, never counted as categories.
//
// It extracts numbers robustly ("$1,234.50", "(500)" → −500, "" → nothing) and never invents a
// value: a blank cell is absent, not zero. The reader for each format (xlsx via exceljs, csv here)
// only turns bytes into a 2-D array of cells; ALL of the understanding is in `parseRows`, which is
// pure and unit-tested without any file at all.

const YEAR_MIN = 1900;
const YEAR_MAX = 2100;

const INCOME_WORDS = [
  'income', 'revenue', 'contribution', 'contributions', 'interest', 'assessment', 'assessments',
  'levy', 'levies', 'funding', 'deposit', 'deposits', 'transfer in', 'inflow', 'receipt', 'receipts',
];
const EXPENSE_WORDS = [
  'expense', 'expenses', 'expenditure', 'replacement', 'replace', 'repair', 'repairs', 'cost',
  'costs', 'capital', 'project', 'projects', 'disbursement', 'withdrawal', 'transfer out', 'outflow',
  'work', 'works', 'reserve expenditure', 'maintenance',
];

/** Turn a spreadsheet cell into a number, or null when there is genuinely no number there. */
export function toNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let s = String(value).trim();
  if (s === '' || s === '-' || s === '–' || s === '—' || s === 'n/a' || s.toLowerCase() === 'na') return null;
  // Accounting negatives: (1,234) → -1234.
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[$£€,\s]/g, '').replace(/%$/, '');
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  }
  if (s === '' || !/^\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const isYear = (value) => {
  const n = toNumber(value);
  return n !== null && Number.isInteger(n) && n >= YEAR_MIN && n <= YEAR_MAX;
};

const textOf = (value) => {
  if (value === null || value === undefined) return '';
  return String(value).trim();
};

function classify(label, sectionGroup) {
  const l = label.toLowerCase();
  const hasIncome = INCOME_WORDS.some((w) => l.includes(w));
  const hasExpense = EXPENSE_WORDS.some((w) => l.includes(w));
  // The row's own words win; the section it sits under is the tie-breaker / fallback.
  if (hasExpense && !hasIncome) return 'expense';
  if (hasIncome && !hasExpense) return 'income';
  return sectionGroup || 'other';
}

const isTotalRow = (label) => /\btotals?\b|\bsubtotal\b|\bnet\b|\bclosing balance\b|\bopening balance\b/i.test(label);

/**
 * Parse a 2-D array of cells (rows of columns) into a dynamic Reserve Fund structure.
 *
 * @param {Array<Array<*>>} rows
 * @param {{ sheetName?: string, sourceFormat?: string }} [meta]
 */
export function parseRows(rows, meta = {}) {
  const grid = (rows || []).map((r) => (Array.isArray(r) ? r : [r]));

  // 1. HEADER ROW = the row with the most year-like cells.
  let headerIndex = -1;
  let bestYears = 0;
  grid.forEach((row, i) => {
    const count = row.filter(isYear).length;
    if (count > bestYears) {
      bestYears = count;
      headerIndex = i;
    }
  });

  if (headerIndex === -1 || bestYears < 2) {
    const err = new Error(
      'No year columns were found in this spreadsheet. A Reserve Fund import needs a row of years ' +
        '(e.g. 2024, 2025, 2026…) across the top of the data.'
    );
    err.code = 'RESERVE_FUND_IMPORT_NO_YEARS';
    throw err;
  }

  const headerRow = grid[headerIndex];
  // The year columns, in sheet order, remembering which physical column each year sits in.
  const yearColumns = [];
  headerRow.forEach((cell, col) => {
    if (isYear(cell)) yearColumns.push({ col, year: toNumber(cell) });
  });
  const years = [...new Set(yearColumns.map((y) => y.year))].sort((a, b) => a - b);

  // The LABEL column: the first column, before the first year column, that carries text.
  const firstYearCol = Math.min(...yearColumns.map((y) => y.col));
  let labelCol = 0;
  for (let col = 0; col < firstYearCol; col++) {
    const hasText = grid.slice(headerIndex + 1).some((row) => textOf(row[col]) !== '' && toNumber(row[col]) === null);
    if (hasText) {
      labelCol = col;
      break;
    }
  }
  const labelHeader = textOf(headerRow[labelCol]) || 'Category';

  // 2. DATA ROWS below the header.
  const categories = [];
  const totals = [];
  let sectionGroup = null;

  for (let i = headerIndex + 1; i < grid.length; i++) {
    const row = grid[i];
    const label = textOf(row[labelCol]);
    if (label === '') continue;

    const values = {};
    let valueCount = 0;
    for (const { col, year } of yearColumns) {
      const n = toNumber(row[col]);
      if (n !== null) {
        // Repeated year columns (some sheets split a year) sum into one.
        values[year] = (values[year] ?? 0) + n;
        valueCount += 1;
      }
    }

    // A label with no numbers is a SECTION HEADING — it sets the group for the rows beneath it.
    if (valueCount === 0) {
      const g = classify(label, null);
      sectionGroup = g === 'other' ? sectionGroup : g;
      continue;
    }

    const group = classify(label, sectionGroup);
    const entry = {
      label,
      group,
      values,
      total: Object.values(values).reduce((a, b) => a + b, 0),
    };
    if (isTotalRow(label)) totals.push(entry);
    else categories.push(entry);
  }

  if (categories.length === 0) {
    const err = new Error(
      'No category rows with values were found under the year header. The sheet may be an unusual ' +
        'layout — check that categories run down the left and values sit under each year.'
    );
    err.code = 'RESERVE_FUND_IMPORT_NO_ROWS';
    throw err;
  }

  // 3. YEARLY TOTALS, computed from the categories (never trusting a "Total" row we might misread).
  const yearlyTotals = { income: {}, expense: {}, net: {} };
  for (const year of years) {
    const income = sumForYear(categories, year, 'income');
    const expense = sumForYear(categories, year, 'expense');
    yearlyTotals.income[year] = income;
    yearlyTotals.expense[year] = expense;
    yearlyTotals.net[year] = round2(income - expense);
  }

  return {
    sourceFormat: meta.sourceFormat ?? null,
    sheetName: meta.sheetName ?? null,
    labelHeader,
    years,
    categories,
    totals,
    yearlyTotals,
    meta: {
      rowCount: grid.length,
      headerRow: headerIndex,
      yearColumns: yearColumns.length,
      categoryCount: categories.length,
    },
  };
}

function sumForYear(categories, year, group) {
  return round2(
    categories
      .filter((c) => c.group === group)
      .reduce((sum, c) => sum + (c.values[year] ?? 0), 0)
  );
}

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// --- format readers: bytes → a 2-D array of cells. No understanding here. ------------------------

/** CSV/TSV → rows. A small, dependency-free reader that honours quoted fields and either delimiter. */
export function readCsv(text) {
  const content = String(text).replace(/^﻿/, ''); // strip a BOM
  const delimiter = content.includes('\t') && !content.includes(',') ? '\t' : ',';
  const rows = [];
  let field = '';
  let row = [];
  let inQuotes = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** XLSX → { rows, sheetName }. exceljs is imported lazily so it can never break server startup. */
export async function readXlsx(buffer) {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  // Pick the sheet that actually holds the data: the one with the most year-like header cells.
  let best = null;
  workbook.eachSheet((sheet) => {
    const rows = worksheetToRows(sheet);
    const score = rows.reduce((max, r) => Math.max(max, r.filter(isYear).length), 0);
    if (!best || score > best.score) best = { rows, score, sheetName: sheet.name };
  });

  if (!best) {
    const err = new Error('The workbook has no sheets.');
    err.code = 'RESERVE_FUND_IMPORT_EMPTY';
    throw err;
  }
  return { rows: best.rows, sheetName: best.sheetName };
}

/** One exceljs worksheet → a dense 2-D array of primitive cell values. */
function worksheetToRows(sheet) {
  const rows = [];
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const cells = [];
    row.eachCell({ includeEmpty: true }, (cell) => {
      cells.push(cellValue(cell.value));
    });
    rows.push(cells);
  });
  return rows;
}

/** Reduce an exceljs cell value (which may be a formula/rich-text/date object) to a primitive. */
function cellValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if (value instanceof Date) return value.getUTCFullYear();
    if ('result' in value) return value.result; // formula → its computed result
    if ('text' in value) return value.text; // hyperlink / rich text
    if (Array.isArray(value.richText)) return value.richText.map((t) => t.text).join('');
    return '';
  }
  return value;
}

/**
 * Parse an uploaded spreadsheet buffer into the dynamic Reserve Fund structure.
 *
 * @param {Buffer} buffer
 * @param {{ mime?: string, filename?: string }} [opts]
 */
export async function parseSpreadsheet(buffer, { mime = '', filename = '' } = {}) {
  const name = String(filename).toLowerCase();
  const isCsv = mime.includes('csv') || name.endsWith('.csv') || name.endsWith('.tsv') || mime === 'text/plain';
  const isXlsx =
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    name.endsWith('.xlsx') ||
    name.endsWith('.xlsm');

  if (isCsv && !isXlsx) {
    const rows = readCsv(buffer.toString('utf8'));
    return parseRows(rows, { sourceFormat: 'csv' });
  }
  if (isXlsx) {
    const { rows, sheetName } = await readXlsx(buffer);
    return parseRows(rows, { sourceFormat: 'xlsx', sheetName });
  }

  const err = new Error(
    `"${mime || filename || 'that file'}" is not a spreadsheet this importer can read. Upload a .xlsx or .csv file.`
  );
  err.code = 'RESERVE_FUND_IMPORT_UNSUPPORTED';
  throw err;
}

export default { parseSpreadsheet, parseRows, readCsv, readXlsx, toNumber };

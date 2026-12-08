// ASC 3D Takeoff — Reserve Fund spreadsheet parser (dynamic, layout-agnostic).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parseRows, readCsv, toNumber, parseSpreadsheet } from '../src/reserveFunds/spreadsheetParser.js';
import { analyzeImport } from '../src/services/reserveFund.analysis.js';
import { ReserveFundService } from '../src/services/ReserveFundService.js';

test('toNumber reads money, accounting negatives and blanks', () => {
  assert.equal(toNumber('$1,234.50'), 1234.5);
  assert.equal(toNumber('(500)'), -500);
  assert.equal(toNumber('2,000'), 2000);
  assert.equal(toNumber(''), null);
  assert.equal(toNumber('-'), null);
  assert.equal(toNumber('n/a'), null);
  assert.equal(toNumber(42), 42);
});

test('parseRows detects the year header, the label column, and per-year values', () => {
  const rows = [
    ['Capital Asset Plan', '', '', ''],
    ['Category', 2024, 2025, 2026],
    ['INCOME', '', '', ''],
    ['Owner Contributions', 100000, 103000, 106090],
    ['Interest Income', 2000, 2100, 2200],
    ['EXPENSES', '', '', ''],
    ['Roof Replacement', 0, 0, 250000],
    ['Elevator Modernization', 0, 80000, 0],
    ['Total Expenses', 0, 80000, 250000],
  ];
  const result = parseRows(rows, { sourceFormat: 'csv' });

  assert.deepEqual(result.years, [2024, 2025, 2026]);
  assert.equal(result.labelHeader, 'Category');
  assert.equal(result.categories.length, 4, 'four real categories (the Total row is excluded)');

  const contributions = result.categories.find((c) => c.label === 'Owner Contributions');
  assert.equal(contributions.group, 'income');
  assert.equal(contributions.values[2025], 103000);

  const roof = result.categories.find((c) => c.label === 'Roof Replacement');
  assert.equal(roof.group, 'expense', 'section heading + keyword classify it as expense');
  assert.equal(roof.values[2026], 250000);

  // Yearly totals are computed from categories, not read from the (excluded) Total row.
  assert.equal(result.yearlyTotals.income[2024], 102000);
  assert.equal(result.yearlyTotals.expense[2026], 250000);
  assert.equal(result.yearlyTotals.net[2024], 102000);
  assert.ok(result.totals.length >= 1, 'the Total row is kept aside, not thrown away');
});

test('parseRows works with a totally different layout and vocabulary', () => {
  // No section headings; years not starting at a round number; only expenses.
  const rows = [
    ['Reserve Study — Component Schedule'],
    ['Component', '2030', '2031', '2032', '2033'],
    ['Asphalt Paving', '', '', '45,000', ''],
    ['Boiler', '', '12,500', '', ''],
  ];
  const result = parseRows(rows);
  assert.deepEqual(result.years, [2030, 2031, 2032, 2033]);
  assert.equal(result.categories.length, 2);
  // No income words anywhere → these are "other", which the UI still renders.
  assert.equal(result.categories[0].group, 'other');
  assert.equal(result.categories.find((c) => c.label === 'Boiler').values[2031], 12500);
});

test('parseRows refuses a sheet with no year columns, with an actionable code', () => {
  assert.throws(
    () => parseRows([['Name', 'Amount'], ['Roof', 1000]]),
    (e) => e.code === 'RESERVE_FUND_IMPORT_NO_YEARS'
  );
});

test('readCsv honours quoted fields containing commas', () => {
  const rows = readCsv('Category,2024,2025\n"Roofing, membrane",1000,2000\n');
  assert.deepEqual(rows[1], ['Roofing, membrane', '1000', '2000']);
});

test('analyzeImport computes annual increases, trends and category shares deterministically', () => {
  const imported = parseRows([
    ['Category', 2024, 2025, 2026],
    ['EXPENSES', '', '', ''],
    ['Roof', 100, 110, 121],
    ['Boiler', 100, 90, 79],
  ]);
  const a = analyzeImport(imported);

  assert.equal(a.summary.totalExpense, 600);
  assert.equal(a.annualIncrease.expense[0].fromYear, 2024);
  assert.equal(a.annualIncrease.expense[0].pct, 0, '(100+100)→(110+90) is flat between 2024 and 2025');
  assert.equal(a.trends.expense.direction, 'flat', 'total expense is 200 every year');
  const roof = a.categories.find((c) => c.label === 'Roof');
  assert.equal(roof.sharePct, 55.17, 'Roof is 331 of 600 expense total');
});

test('parseSpreadsheet reads a real .xlsx workbook (exceljs round-trip)', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Reserve');
  ws.addRow(['Category', 2024, 2025, 2026]);
  ws.addRow(['Owner Contributions', 100000, 103000, 106090]);
  ws.addRow(['Roof Replacement', 0, 0, 250000]);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());

  const parsed = await parseSpreadsheet(buffer, { filename: 'plan.xlsx' });
  assert.equal(parsed.sourceFormat, 'xlsx');
  assert.deepEqual(parsed.years, [2024, 2025, 2026]);
  assert.equal(parsed.categories.find((c) => c.label === 'Owner Contributions').group, 'income');
  assert.equal(parsed.categories.find((c) => c.label === 'Roof Replacement').values[2026], 250000);
});

test('ReserveFundService.importSpreadsheet parses, analyses and stores — no AI provider needed', async () => {
  const stored = {};
  const repo = {
    async getHeaderById() {
      return { id: 'plan-1', buildingId: 'b1', importedData: stored.importedData ?? null };
    },
    async update(_ctx, id, data) {
      Object.assign(stored, data);
      return { id, ...data };
    },
  };
  const unconfigured = {
    async resolve() {
      return { configured: false, provider: null, reason: 'No AI provider is connected.', config: {} };
    },
  };
  const service = new ReserveFundService(repo, { configService: unconfigured });

  const csv = 'Category,2024,2025,2026\nOwner Contributions,100000,103000,106090\nRoof Replacement,0,0,250000\n';
  const content = `data:text/csv;base64,${Buffer.from(csv).toString('base64')}`;

  const plan = await service.importSpreadsheet({ companyId: 'c1' }, 'plan-1', { content, filename: 'plan.csv' });

  assert.deepEqual(plan.importedData.years, [2024, 2025, 2026]);
  assert.equal(plan.aiAnalysis.method, 'deterministic', 'deterministic analysis runs with no provider');
  assert.equal(plan.aiAnalysis.narrative, null, 'and the AI narrative is honestly absent');
  assert.equal(plan.aiAnalysis.ai.ran, false);
  assert.ok(plan.aiAnalysis.summary.totalExpense === 250000);
});

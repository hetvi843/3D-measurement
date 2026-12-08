// ASC 3D Takeoff — Reserve Fund import analysis (pure).
//
// After a spreadsheet is imported (spreadsheetParser.js), this turns the raw structure into the
// things the client asked the AI to "understand": annual increases, trends, category shares, and
// income/expense totals — the data prepared for the calculations the plan runs on.
//
// The important design choice, mirroring SCOUT: the ANALYSIS IS DETERMINISTIC and always available.
// The numbers (year-on-year increase, CAGR, totals, shares) are arithmetic, not a model's opinion,
// so they are computed here with no AI provider at all. A connected provider adds a NARRATIVE on
// top — a plain-language read of these same numbers — but never replaces or invents them. That is
// why an imported plan is useful the moment it is imported, whether or not AI is connected.

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const pct = (n) => (n === null ? null : round2(n * 100));

/**
 * Deterministic analysis of a parsed spreadsheet (`parseRows` output).
 *
 * @param {object} imported  { years, categories, yearlyTotals, ... }
 * @returns {object} analysis with annual increases, trends, and category summaries
 */
export function analyzeImport(imported) {
  const years = [...(imported?.years || [])].sort((a, b) => a - b);
  const categories = imported?.categories || [];
  const yearly = imported?.yearlyTotals || { income: {}, expense: {}, net: {} };

  const seriesOf = (group) => years.map((y) => Number(yearly[group]?.[y] ?? 0));
  const income = seriesOf('income');
  const expense = seriesOf('expense');

  const totalIncome = round2(income.reduce((a, b) => a + b, 0));
  const totalExpense = round2(expense.reduce((a, b) => a + b, 0));

  return {
    generatedAt: new Date().toISOString(),
    years,
    summary: {
      firstYear: years[0] ?? null,
      lastYear: years[years.length - 1] ?? null,
      yearCount: years.length,
      categoryCount: categories.length,
      totalIncome,
      totalExpense,
      net: round2(totalIncome - totalExpense),
    },
    // Year-on-year change, per group — the "annual increases" the client wants identified.
    annualIncrease: {
      income: yearOnYear(years, income),
      expense: yearOnYear(years, expense),
    },
    // The long-run direction and compound annual growth rate of each group.
    trends: {
      income: trendOf(years, income),
      expense: trendOf(years, expense),
    },
    // Every detected category, with its total and its share of its own group — so the UI can show
    // "Roof Replacement is 40% of expenses" without recomputing anything.
    categories: summariseCategories(categories, totalIncome, totalExpense),
  };
}

/** [{ fromYear, toYear, from, to, delta, pct }] between consecutive years. */
function yearOnYear(years, series) {
  const out = [];
  for (let i = 1; i < years.length; i++) {
    const from = series[i - 1];
    const to = series[i];
    out.push({
      fromYear: years[i - 1],
      toYear: years[i],
      from: round2(from),
      to: round2(to),
      delta: round2(to - from),
      // Growth relative to the earlier year; null when it was zero (division undefined, not "∞%").
      pct: from === 0 ? null : pct((to - from) / Math.abs(from)),
    });
  }
  return out;
}

/** Direction + compound annual growth rate over the whole window. */
function trendOf(years, series) {
  if (series.length < 2) return { direction: 'flat', cagrPct: null };
  const first = series[0];
  const last = series[series.length - 1];
  const periods = years[years.length - 1] - years[0];

  let cagr = null;
  if (first > 0 && last > 0 && periods > 0) {
    cagr = pct(Math.pow(last / first, 1 / periods) - 1);
  }
  const direction = last > first * 1.001 ? 'rising' : last < first * 0.999 ? 'falling' : 'flat';
  return { direction, cagrPct: cagr, first: round2(first), last: round2(last) };
}

function summariseCategories(categories, totalIncome, totalExpense) {
  return categories
    .map((c) => {
      const groupTotal = c.group === 'income' ? totalIncome : c.group === 'expense' ? totalExpense : 0;
      return {
        label: c.label,
        group: c.group,
        total: round2(c.total),
        sharePct: groupTotal > 0 ? pct(c.total / groupTotal) : null,
      };
    })
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
}

/** The compact numeric brief handed to an AI provider to write the narrative from. */
export function analysisBrief(imported, analysis) {
  const lines = [];
  lines.push(`Years: ${analysis.years.join(', ')}`);
  lines.push(
    `Totals over the period — income ${analysis.summary.totalIncome}, expense ${analysis.summary.totalExpense}, net ${analysis.summary.net}.`
  );
  lines.push(
    `Income trend: ${analysis.trends.income.direction} (CAGR ${analysis.trends.income.cagrPct ?? 'n/a'}%). ` +
      `Expense trend: ${analysis.trends.expense.direction} (CAGR ${analysis.trends.expense.cagrPct ?? 'n/a'}%).`
  );
  const topExpense = analysis.categories.filter((c) => c.group === 'expense').slice(0, 8);
  if (topExpense.length) {
    lines.push('Largest expense categories:');
    for (const c of topExpense) lines.push(`  - ${c.label}: ${c.total}${c.sharePct != null ? ` (${c.sharePct}% of expenses)` : ''}`);
  }
  const income = analysis.categories.filter((c) => c.group === 'income').slice(0, 8);
  if (income.length) {
    lines.push('Income categories:');
    for (const c of income) lines.push(`  - ${c.label}: ${c.total}${c.sharePct != null ? ` (${c.sharePct}% of income)` : ''}`);
  }
  return lines.join('\n');
}

export default { analyzeImport, analysisBrief };

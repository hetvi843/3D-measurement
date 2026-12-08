// ASC 3D Takeoff — Reserve Fund calculations (pure, framework- & DB-agnostic).
//
// The quantitative core of a reserve fund study. Every function here is pure (no I/O, no
// tenant context) so it can be unit-tested in isolation and reused by the service:
//
//   • remainingUsefulLifeYears — how many years an asset has left at a reference year
//   • replacementYear          — the year an asset is expected to need replacement
//   • projectedReplacementCost — today's replacement cost inflated to a future year
//   • assetReplacementSchedule — the (possibly recurring) replacements within a horizon
//   • buildForecast            — the year-by-year funding model (CapEx, balances, funding)
//   • recommendedLevelContribution — the level annual contribution that stays fully funded
//
// Money is handled as plain JS numbers here; the service converts Prisma Decimals to/from
// numbers at the boundary. Rates are fractions (0.03 = 3%).

/** Round to 2 decimal places (currency), avoiding binary-fp drift. */
export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/**
 * Remaining Useful Life (years) at `baseYear`.
 *   • null when the expected lifespan is unknown (cannot forecast)
 *   • full expected life when there is no install date (assume installed at baseYear)
 *   • otherwise expectedLifeYears − (baseYear − installYear), floored at 0
 * @param {{ expectedLifeYears?: number|null, installDate?: Date|string|null }} asset
 * @param {number} baseYear
 * @returns {number|null}
 */
export function remainingUsefulLifeYears(asset, baseYear) {
  const life = asset?.expectedLifeYears;
  if (life == null) return null;
  if (!asset.installDate) return life;
  const installYear = new Date(asset.installDate).getFullYear();
  const elapsed = baseYear - installYear;
  return Math.max(0, life - elapsed);
}

/**
 * The calendar year an asset is first expected to need replacement.
 * @returns {number|null} null when RUL is unknown
 */
export function replacementYear(asset, baseYear) {
  const rul = remainingUsefulLifeYears(asset, baseYear);
  if (rul == null) return null;
  return baseYear + rul;
}

/**
 * Replacement cost projected forward with compound inflation.
 *   projected = baseCost × (1 + inflationRate) ^ yearsAhead
 * @returns {number|null} null when baseCost is unknown
 */
export function projectedReplacementCost(baseCost, inflationRate, yearsAhead) {
  if (baseCost == null) return null;
  const rate = Number(inflationRate) || 0;
  return Number(baseCost) * Math.pow(1 + rate, Math.max(0, yearsAhead));
}

/**
 * All replacements for one asset that fall within [baseYear, baseYear + horizon − 1],
 * including RECURRING replacements every `expectedLifeYears` (a roof replaced at year 8
 * with a 25-year life is replaced again at year 33, etc.). Each occurrence's cost is
 * inflated to its own year.
 *
 * Returns [] when the asset cannot be forecast (no expected life or no replacement cost).
 *
 * @param {object} asset { id, name, expectedLifeYears, installDate, replacementCost }
 * @param {{ baseYear: number, horizonYears: number, inflationRate: number }} opts
 * @returns {Array<{ assetId, name, year, isFirstReplacement, remainingUsefulLifeYears,
 *   baseCost, projectedCost }>}
 */
export function assetReplacementSchedule(asset, { baseYear, horizonYears, inflationRate }) {
  const out = [];
  const life = asset?.expectedLifeYears;
  if (life == null || life <= 0) return out;
  if (asset.replacementCost == null) return out;

  const rul = remainingUsefulLifeYears(asset, baseYear);
  if (rul == null) return out;

  const endYear = baseYear + horizonYears - 1;
  const baseCost = Number(asset.replacementCost);
  let occurrence = 0;
  for (let y = baseYear + rul; y <= endYear; y += life) {
    const yearsAhead = y - baseYear;
    out.push({
      assetId: asset.id,
      name: asset.name,
      year: y,
      isFirstReplacement: occurrence === 0,
      remainingUsefulLifeYears: occurrence === 0 ? rul : null,
      baseCost: round2(baseCost),
      projectedCost: round2(projectedReplacementCost(baseCost, inflationRate, yearsAhead)),
    });
    occurrence += 1;
  }
  return out;
}

/**
 * The smallest LEVEL (constant) annual contribution that keeps the closing balance ≥ 0 in
 * every year of the horizon — the "fully funded" contribution. Solved by binary search
 * because interest compounding has no clean closed form here.
 *
 * @param {{ baseYear, horizonYears, openingBalance, interestRate, expenseByYear: Map<number,number> }} p
 * @returns {number}
 */
export function recommendedLevelContribution({
  baseYear,
  horizonYears,
  openingBalance,
  interestRate,
  expenseByYear,
}) {
  const minClosing = (contribution) => {
    let balance = openingBalance;
    let min = Infinity;
    for (let i = 0; i < horizonYears; i++) {
      const yr = baseYear + i;
      const interest = balance * interestRate;
      balance = balance + interest + contribution - (expenseByYear.get(yr) ?? 0);
      if (balance < min) min = balance;
    }
    return min;
  };

  if (minClosing(0) >= 0) return 0; // already fully funded with no contributions
  let lo = 0;
  let hi = 1;
  // Grow the upper bound until it funds the plan.
  while (minClosing(hi) < 0 && hi < 1e15) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (minClosing(mid) >= 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Build the year-by-year funding projection from a plan + its items.
 *
 *   openingBalance(y) = closingBalance(y−1)        (plan.openingBalance for the first year)
 *   interest(y)       = openingBalance(y) × interestRate
 *   closingBalance(y) = openingBalance(y) + interest(y) + contribution(y) − expenditure(y)
 *
 * @param {object} plan  { planStartYear, horizonYears, openingBalance, inflationRate, interestRate }
 * @param {Array<{ id, assetId, year, description, expense, contribution }>} items
 * @param {{ funding?: 'as_entered'|'level' }} [opts]
 */
export function buildForecast(plan, items = [], { funding = 'as_entered' } = {}) {
  const baseYear = plan.planStartYear;
  const horizonYears = plan.horizonYears;
  const openingBalance = Number(plan.openingBalance) || 0;
  const interestRate = Number(plan.interestRate) || 0;
  const inflationRate = Number(plan.inflationRate) || 0;

  const expenseByYear = new Map();
  const contributionByYear = new Map();
  const itemsByYear = new Map();
  for (const it of items) {
    const yr = it.year;
    expenseByYear.set(yr, (expenseByYear.get(yr) ?? 0) + (Number(it.expense) || 0));
    contributionByYear.set(yr, (contributionByYear.get(yr) ?? 0) + (Number(it.contribution) || 0));
    const arr = itemsByYear.get(yr) ?? [];
    arr.push(it);
    itemsByYear.set(yr, arr);
  }

  const recommended = recommendedLevelContribution({
    baseYear,
    horizonYears,
    openingBalance,
    interestRate,
    expenseByYear,
  });
  const useLevel = funding === 'level';

  const years = [];
  let balance = openingBalance;
  let totalExpenditure = 0;
  let totalContributions = 0;
  let minBalance = Infinity;
  let peakExpenditure = { year: null, amount: 0 };

  for (let i = 0; i < horizonYears; i++) {
    const year = baseYear + i;
    const opening = balance;
    const interest = round2(opening * interestRate);
    const contribution = round2(useLevel ? recommended : contributionByYear.get(year) ?? 0);
    const expenditure = round2(expenseByYear.get(year) ?? 0);
    const closing = round2(opening + interest + contribution - expenditure);
    balance = closing;

    totalExpenditure += expenditure;
    totalContributions += contribution;
    if (closing < minBalance) minBalance = closing;
    if (expenditure > peakExpenditure.amount) peakExpenditure = { year, amount: expenditure };

    years.push({
      year,
      openingBalance: round2(opening),
      contribution,
      interest,
      expenditure,
      closingBalance: closing,
      items: (itemsByYear.get(year) ?? []).map((li) => ({
        itemId: li.id,
        assetId: li.assetId ?? null,
        description: li.description ?? null,
        expense: round2(Number(li.expense) || 0),
      })),
    });
  }

  return {
    baseYear,
    horizonYears,
    fundingBasis: useLevel ? 'level' : 'as_entered',
    parameters: { openingBalance: round2(openingBalance), inflationRate, interestRate },
    recommendedAnnualContribution: round2(recommended),
    summary: {
      totalExpenditure: round2(totalExpenditure),
      totalContributions: round2(totalContributions),
      minimumBalance: round2(minBalance === Infinity ? openingBalance : minBalance),
      endingBalance: round2(balance),
      // Tolerate sub-cent rounding noise when judging "fully funded".
      fullyFunded: minBalance >= -0.005,
      peakExpenditure,
    },
    years,
    // Capital Expenditure Projections: the years that carry replacement spending.
    capitalExpenditureProjections: years
      .filter((y) => y.expenditure > 0)
      .map((y) => ({ year: y.year, amount: y.expenditure })),
  };
}

export default {
  round2,
  remainingUsefulLifeYears,
  replacementYear,
  projectedReplacementCost,
  assetReplacementSchedule,
  recommendedLevelContribution,
  buildForecast,
};

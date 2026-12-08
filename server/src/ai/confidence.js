// ASC 3D Takeoff — confidence bands (TASK 14).
//
// Every AI result carries a confidence. This turns that number into the band the UI colours by
// and, more importantly, into the rule that decides whether a human MUST look at it:
//
//   high    ≥ 0.85   green    — auto-highlighted, still requires an explicit approve
//   medium  ≥ 0.60   yellow   — requires approval
//   low     <  0.60  red      — requires approval, and is never included in a bulk "approve all"
//
// Note what "high" does NOT mean: it does not mean auto-save. TASK 9 is absolute — the AI never
// writes a measurement. `requiresApproval` is true for every band; the bands only change how
// loudly the UI asks. `bulkApprovable` is the one place the distinction bites: an "approve all"
// action may sweep up high/medium proposals, but a low-confidence one always has to be looked at.

import { aiConfig } from './ai.config.js';

export const BANDS = ['low', 'medium', 'high'];

export const BAND_COLORS = {
  high: '#16a34a', // green
  medium: '#ca8a04', // yellow
  low: '#dc2626', // red
};

/** @returns {'high'|'medium'|'low'} */
export function bandOf(confidence, thresholds = aiConfig.confidence) {
  const value = Number(confidence);
  if (!Number.isFinite(value)) return 'low';
  if (value >= thresholds.high) return 'high';
  if (value >= thresholds.medium) return 'medium';
  return 'low';
}

/**
 * The full confidence descriptor stamped onto every proposal, so the client never has to
 * re-derive a band (and so the band can never drift between server and UI).
 *
 * The field is `bandColor`, NOT `color`: a proposal already has a `color` — the colour of the
 * building element it was classified as, which drives how it renders on the canvas, in the
 * sidebar and in the export. They are different things and must not collide.
 */
export function describeConfidence(confidence, thresholds = aiConfig.confidence) {
  const value = clamp(confidence);
  const band = bandOf(value, thresholds);
  return {
    confidence: value,
    band,
    bandColor: BAND_COLORS[band],
    // TASK 9 / TASK 15: nothing the AI produces is ever committed without a person saying yes.
    requiresApproval: true,
    // A low-confidence proposal must be opened and looked at individually.
    bulkApprovable: band !== 'low',
  };
}

/**
 * Combine several independent signals into one confidence.
 *
 * Used where a proposal's certainty is genuinely the product of separate uncertainties — e.g.
 * a space is only as trustworthy as (the boundary we traced) × (the text we read) × (the
 * classification we matched). Multiplying is the honest combination: three "probably"s are not
 * a "definitely". Weights let a signal count for more without letting it dominate.
 */
export function combineConfidence(signals) {
  const entries = Object.values(signals || {}).filter((s) => Number.isFinite(s?.value));
  if (entries.length === 0) return 0;

  let product = 1;
  let totalWeight = 0;
  for (const { value, weight = 1 } of entries) {
    product *= clamp(value) ** weight;
    totalWeight += weight;
  }
  // Geometric mean — keeps the result on the same 0..1 scale rather than collapsing toward 0
  // as more signals are added.
  return round(product ** (1 / totalWeight));
}

const clamp = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const round = (v) => Math.round(v * 1000) / 1000;

export default describeConfidence;

// ASC 3D Takeoff — small date/time formatting helpers (shared UI copy).
//
// Dependency-free: relative "time ago" phrasing plus absolute date/time formatting for
// the activity timeline and anywhere else that needs friendly timestamps.

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/**
 * A short relative label for a past (or near-future) timestamp, e.g. "just now",
 * "5 mins ago", "Yesterday", "3 days ago", "Jul 2". Returns '' for a missing/invalid date.
 */
export function relativeTime(value, now = Date.now()) {
  if (!value) return '';
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return '';

  const diff = now - then;
  const abs = Math.abs(diff);

  if (abs < MIN) return 'just now';
  if (abs < HOUR) {
    const m = Math.round(abs / MIN);
    return diff >= 0 ? `${m} min${m === 1 ? '' : 's'} ago` : `in ${m} min${m === 1 ? '' : 's'}`;
  }
  if (abs < DAY) {
    const h = Math.round(abs / HOUR);
    return diff >= 0 ? `${h} hour${h === 1 ? '' : 's'} ago` : `in ${h} hour${h === 1 ? '' : 's'}`;
  }

  const days = Math.round(abs / DAY);
  if (days === 1) return diff >= 0 ? 'Yesterday' : 'Tomorrow';
  if (days < 7) return diff >= 0 ? `${days} days ago` : `in ${days} days`;

  // Older than a week → an absolute short date (with year only if it differs).
  const d = new Date(then);
  const sameYear = new Date(now).getFullYear() === d.getFullYear();
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** Absolute, locale-aware date + time (e.g. "Jul 2, 2026, 3:04 PM"). '' for invalid input. */
export function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default { relativeTime, formatDateTime };

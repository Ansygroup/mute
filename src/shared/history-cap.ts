/**
 * How many characters of earlier conversation one request carries.
 *
 * The thread loads its last 30 messages and every one of them used to go into
 * the request whole. Measured on the 15 real sessions of 2026-12-07: 6 of them
 * carried a history window over 16,000 characters, the largest 59,529, and the
 * three that died on a 413 did so with the whole window in the body.
 *
 * 16,000 is the one provider cap measured directly rather than guessed: the
 * Pollinations free tier answers over it with "Prompt too long for the free
 * Classic API: 16,000 characters max ... counting messages and tools". The
 * window is measured with the row as it will be rendered, which over-counts a
 * little, so the cut is conservative.
 */
export const HISTORY_CHARS = 16_000;

export interface CappedHistory<T> {
  rows: T[];
  omitted: number;
}

function size(row: unknown) {
  try {
    return JSON.stringify(row)?.length ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Keeps the newest rows that fit, in their original order. The newest row is
 * always kept, even when it alone is over the budget: a request without the
 * owner's current message is worse than a request over the budget.
 */
export function capHistory<T>(rows: T[], budget = HISTORY_CHARS): CappedHistory<T> {
  if (rows.length === 0) return { rows: [], omitted: 0 };
  let used = 0;
  let first = rows.length - 1;
  for (let index = rows.length - 1; index >= 0; index--) {
    const next = used + size(rows[index]);
    if (index < rows.length - 1 && next > budget) break;
    used = next;
    first = index;
  }
  return { rows: rows.slice(first), omitted: first };
}

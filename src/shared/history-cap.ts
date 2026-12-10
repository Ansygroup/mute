import { historyBudget, requestPartBudget } from './request-ceiling.ts';

/**
 * The provider ceiling the history window is not.
 *
 * A thread used to load its history against this same 16,000 number, so one figure stood for two
 * different things: the most a provider accepts, and how much of it the earlier conversation may
 * take. Measured 2026-12-10 on a real turn (main `0609df32`): the declared tools were 9,948
 * characters and the system message 6,114, so the fixed parts alone came to 16,062 and the
 * history budget was zero. The window is `historyWindowChars`, which is what the fitted request
 * leaves; the ceiling is only the point where the provider refuses.
 */
export const HISTORY_CHARS = 16_000;

/**
 * The history the request is built to, which is smaller than the provider's refusal point.
 *
 * A request is fitted to `summariseAtCharacters`, and the system message, the tool block and the
 * memory block are never dropped, so the window the thread loads is what is left. Measured
 * 2026-12-10: a 32,837-character request carried 30,382 characters of history, 92% of the body.
 */
export const historyWindowChars = historyBudget({
  system: requestPartBudget.system,
  tools: requestPartBudget.tools,
  memory: requestPartBudget.memory,
  message: 0,
});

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
export function capHistory<T>(rows: T[], budget: number = historyWindowChars): CappedHistory<T> {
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

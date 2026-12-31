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

/** Characters per token, the same four every budget here is written in. */
const charsPerToken = 4;

/**
 * How much of a model's own window the earlier conversation may take.
 *
 * 60%, because the answer is written into the same window: the local definition caps output at
 * 1,024 tokens and the fixed parts (system, tools, memory) sit inside it too, so a budget that
 * filled the window would leave the model nowhere to speak. The rest is slack on purpose - a
 * prefill that runs to the last token of a model's window is a turn that cannot finish.
 */
export const localHistoryShare = 0.6;

/**
 * The ceiling on that share, in characters.
 *
 * 200,000 is about 50,000 tokens. Past it the prefill on one machine costs more than the history
 * earns, and a 262k-token model would otherwise be handed a request it spends minutes reading
 * before it writes a word. The cap is a judgement, written here so it can be argued with.
 */
export const localHistoryCharsCeiling = 200_000;

/**
 * The earlier conversation a model on this computer may carry.
 *
 * The 16,000-character ceiling and the 5,100-character window above are the shared endpoint's:
 * measured against a provider that refuses at 16,000. A model started on this machine has its own
 * window, and handing it the shared road's history is the plumbing limit that makes a working
 * model look short of memory - a 262k model reading two exchanges.
 */
export function localHistoryWindowChars(contextTokens: number) {
  const window = Math.max(0, contextTokens) * charsPerToken;
  return Math.max(
    historyWindowChars,
    Math.min(Math.floor(window * localHistoryShare), localHistoryCharsCeiling),
  );
}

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

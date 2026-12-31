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
  /** How many leading rows are the anchor. The gap starts here when `omitted` is above zero. */
  anchor?: number;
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
export function capHistory<T>(
  rows: T[],
  budget: number = historyWindowChars,
  anchorChars = 0,
): CappedHistory<T> {
  if (rows.length === 0) return { rows: [], omitted: 0 };
  const anchor = Math.max(0, Math.min(anchorChars, budget));
  const tail = Math.max(0, budget - anchor);
  let used = 0;
  let first = rows.length - 1;
  for (let index = rows.length - 1; index >= 0; index--) {
    const next = used + size(rows[index]);
    if (index < rows.length - 1 && next > tail) break;
    used = next;
    first = index;
  }
  /*
   * The anchor: the oldest rows, kept so the request's prefix stops being rewritten. A window that
   * only keeps the newest rows slides by a message every turn, so consecutive requests share no
   * history at all and the provider's cache starts from nothing each time. Measured 2026-12-31 on a
   * 20-turn conversation: 4 rows kept, 0 shared with the previous turn, 65,268 characters of
   * history re-prefilled. The oldest rows never change, so what sits before them stays cached.
   */
  let anchored = 0;
  let anchorUsed = 0;
  while (anchored < first && anchorUsed + size(rows[anchored]) <= anchor) {
    anchorUsed += size(rows[anchored]);
    anchored++;
  }
  const kept = [...rows.slice(0, anchored), ...rows.slice(first)];
  return { rows: kept, omitted: rows.length - kept.length, anchor: anchored };
}

/**
 * The history with one row where the gap is, for the model and not for the screen.
 *
 * Without it the anchor makes the oldest row and the newest row look adjacent, and a model cannot
 * infer a hole it cannot see: it answers as if a conversation that skipped a dozen messages had
 * not skipped them. The row is built into the request and never stored, so the person's thread is
 * unchanged; telling the person is its own piece of work, which needs a surface the thread does
 * not have yet.
 */
export function historyWithGapNote<T extends { role: string; text: string }>(
  rows: readonly T[],
  omitted: number,
  anchor: number,
): Array<T | { role: 'system'; text: string }> {
  if (!omitted || !anchor) return [...rows];
  const note = {
    role: 'system' as const,
    text: `${omitted} message${omitted === 1 ? '' : 's'} between the message above and the message below are out of context: they are still in the conversation, but you cannot see them, so do not treat those two messages as consecutive.`,
  };
  return [...rows.slice(0, anchor), note, ...rows.slice(anchor)];
}

/**
 * How much of the window the anchor may take.
 *
 * 40%: enough that the prefix survives a conversation that has outgrown the window, and small
 * enough that the newest half of the window, where the work is, is still the larger share. The
 * rows between the anchor and the newest rows are dropped, and nothing yet tells the owner when
 * that starts: there is no marker surface in the thread for it, so it waits for one.
 */
export const historyAnchorShare = 0.4;

/*
 * The characters the anchor may take, from the budget the request has. Named rather than written
 * at the call site so there is one place that decides it, and so a call site that stops asking for
 * the anchor can be seen rather than inferred.
 */
export function historyAnchorChars(budget: number) {
  return Math.floor(budget * historyAnchorShare);
}

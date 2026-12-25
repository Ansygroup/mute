/*
 * A turn that repeats the same failure is stopped, not repeated.
 *
 * The key is the tool plus the failure's own class - its code when it has one, otherwise the error's
 * name - and never the message: a message carries ids, paths and amounts, so matching on it would
 * stop a turn that was failing for a new reason each time, and a loop usually varies its arguments
 * while failing the same way, so the arguments stay out of the key too.
 *
 * Three in a row with no successful call of that same tool between them is the stop. One success
 * clears it, and so does a new message from the owner, because that is a fresh attempt.
 *
 * Only a failure that carries a code of its own counts. That is the narrowest rule that can be
 * stated without reading English: an error with a code is the world answering (a host that does not
 * resolve, a connection reset, a service that refused), and an error without one is the tool's own
 * account of what happened, which this guard cannot tell apart from a tool refusing the model's
 * arguments. Those keep their five-call budget, so the guard stops only what it can prove.
 *
 * A failure the caller marks as not this guard's business leaves the streak exactly as it was: it
 * neither counts nor clears. The model's own malformed call is that case. It has its own budget and
 * its own line already (`invalidToolCall` and `InvalidToolCallsError`, five calls with a repair
 * between them), and the error text carries the schema the model got wrong, so counting it here
 * would take that path down at three and never let the repair happen.
 */

import { RepeatedFailureError } from '../ports/agent.ts';

/* Identical failures of one tool before the turn stops. Three, because a fourth attempt on the
 * same coded failure has bought nothing the first three did not. */
export const REPEATED_FAILURE_LIMIT = 3;

/** A failure the world reported: the error carries a code of its own. */
export function carriesCode(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.length > 0;
}

/** The class of a failure: its code when it has one, otherwise the error's own name. */
export function failureClass(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code) return code;
  const name = error instanceof Error ? error.name : '';
  return name && name !== 'Error' ? name : 'error';
}

/**
 * The counting half of the guard.
 *
 * It is an interface because the same table exists twice: here, and in Rust
 * (`crates/repeated-failure`), where the addon answers from it. The two must answer identically, and
 * `tests/fixtures/repeated-failure-cases.json` is what holds them to it.
 */
export interface FailureTable {
  /** One failure under the key the caller built; returns how many in a row that key has now. */
  failed(key: string, tool: string): { count: number };
  /** A successful call of that tool ends whatever wall it was hitting. */
  succeeded(tool: string): void;
  /** The owner's own words start the attempt again. */
  reset(): void;
}

/** The key a failure is counted under: the tool plus the failure's class, never the message. */
export function failureKey(tool: string, error: unknown): string {
  return `${tool}:${failureClass(error)}`;
}

/** The table this file keeps, used when this build has no addon. */
export function localTable(): FailureTable {
  const streaks = new Map<string, number>();
  return {
    failed(key: string) {
      const count = (streaks.get(key) ?? 0) + 1;
      streaks.set(key, count);
      return { count };
    },
    succeeded(tool: string) {
      for (const key of [...streaks.keys()]) if (key.startsWith(`${tool}:`)) streaks.delete(key);
    },
    reset() {
      streaks.clear();
    },
  };
}

export function repeatedFailure(
  skip?: (failure: string) => boolean,
  table: FailureTable = localTable(),
) {
  let streak: { tool: string; label: string; cls: string; count: number; last: string } | undefined;
  return {
    /* The label is the name the owner knows the tool by, and the tool is the key. */
    failed(tool: string, error: unknown, label = tool) {
      const cls = failureClass(error);
      const last = error instanceof Error ? error.message : String(error);
      if (!carriesCode(error) || skip?.(last)) return;
      const { count } = table.failed(failureKey(tool, error), tool);
      streak = { tool, label, cls, count, last };
    },
    succeeded(tool: string) {
      table.succeeded(tool);
      if (streak?.tool === tool) streak = undefined;
    },
    /* The owner's own words start the attempt again, so the count starts again with them. */
    reset() {
      table.reset();
      streak = undefined;
    },
    reached() {
      return Boolean(streak && streak.count >= REPEATED_FAILURE_LIMIT);
    },
    /*
     * The line that ends the turn, or undefined while the streak is short of the limit. It says
     * what happened and what the owner can do about it, because the second half is the part he
     * needs: one more try on his word, or his own look at the thing that kept failing.
     */
    stop(redact: (text: string) => string) {
      if (!streak || streak.count < REPEATED_FAILURE_LIMIT) return undefined;
      return new RepeatedFailureError(
        `I stopped because the same call kept failing: ${streak.label} failed ${REPEATED_FAILURE_LIMIT} times in a row with the same error. Last failure: ${redact(streak.last)} Say go on and I will try it once more, or check that yourself first.`,
      );
    },
  };
}

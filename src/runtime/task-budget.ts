export interface TaskBudgetLimits {
  toolCalls: number;
  minutes: number;
  /** Optional so an existing caller that only sets calls and minutes keeps compiling. */
  tokens?: number;
}

/**
 * What one task may spend before it has to stop and report.
 *
 * The token ceiling is the one that matters: measured 2026-12-22, a twelve-step task on a keyed
 * road is about 127,000 input tokens and on the free tier about 45,000, so 250,000 is roughly two
 * keyed tasks' worth. A loop that reaches it has stopped working and started repeating itself, and
 * the calls and minutes limits below catch the slow version of the same thing.
 */
export const defaultTaskBudget: TaskBudgetLimits = {
  toolCalls: 200,
  minutes: 60,
  tokens: 250_000,
};

export interface BilledUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalTokens?: number;
}

/**
 * Every token one model call is billed for.
 *
 * The provider reports input and cache read as separate fields (src/providers/pi/usage.ts), so
 * counting input and output alone reads a cached call as a fraction of what it spent. A reported
 * total wins when it is larger than the parts, because it is the provider's own sum.
 */
export function billedTokens(usage: BilledUsage): number {
  const parts = [
    usage.inputTokens,
    usage.outputTokens,
    usage.cacheReadTokens,
    usage.cacheWriteTokens,
  ];
  const sum = parts.reduce<number>(
    (total, value) =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? total + value : total,
    0,
  );
  const reported = usage.totalTokens;
  return typeof reported === 'number' && Number.isFinite(reported) && reported > sum
    ? reported
    : sum;
}

/**
 * Charges one model call to a budget.
 *
 * This is the only path from a usage event to the ceiling, so the test that matters drives it
 * with a cached call: a wiring that counted input and output alone would read the same call as
 * almost free and let the task run past its ceiling.
 */
export function chargeUsage(budget: Pick<TaskBudget, 'spendTokens'>, usage: BilledUsage): void {
  budget.spendTokens(billedTokens(usage));
}

export interface TaskBudget {
  spend(): void;
  /** Add what one model call cost, as the provider counted it, cache reads included. */
  spendTokens(tokens: number): void;
  /** What this task has spent so far, so the owner can be shown a number instead of a share. */
  tokensUsed(): number;
  /** The ceiling those tokens are measured against. */
  tokensLimit(): number;
  exceeded(at?: number): string | undefined;
}

export function createTaskBudget(
  limits: TaskBudgetLimits = defaultTaskBudget,
  now: () => number = Date.now,
): TaskBudget {
  const startedAt = now();
  let calls = 0;
  let tokens = 0;
  return {
    spend() {
      calls += 1;
    },
    spendTokens(spent: number) {
      if (Number.isFinite(spent) && spent > 0) tokens += spent;
    },
    tokensUsed() {
      return tokens;
    },
    tokensLimit() {
      return limits.tokens ?? 0;
    },
    exceeded(at = now()) {
      if (limits.tokens !== undefined && tokens >= limits.tokens)
        return `This task has used its ${limits.tokens.toLocaleString('en-US')} tokens.`;
      if (calls >= limits.toolCalls)
        return `This task has used its ${limits.toolCalls} tool calls.`;
      const minutes = Math.floor((at - startedAt) / 60_000);
      if (minutes >= limits.minutes)
        return `This task has run for ${minutes} minutes, past its ${limits.minutes} minute budget.`;
      return undefined;
    },
  };
}

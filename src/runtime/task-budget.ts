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

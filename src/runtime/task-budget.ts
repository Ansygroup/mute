export interface TaskBudgetLimits {
  toolCalls: number;
  minutes: number;
}

export const defaultTaskBudget: TaskBudgetLimits = { toolCalls: 200, minutes: 60 };

export interface TaskBudget {
  spend(): void;
  exceeded(at?: number): string | undefined;
}

export function createTaskBudget(
  limits: TaskBudgetLimits = defaultTaskBudget,
  now: () => number = Date.now,
): TaskBudget {
  const startedAt = now();
  let calls = 0;
  return {
    spend() {
      calls += 1;
    },
    exceeded(at = now()) {
      if (calls >= limits.toolCalls)
        return `This task has used its ${limits.toolCalls} tool calls.`;
      const minutes = Math.floor((at - startedAt) / 60_000);
      if (minutes >= limits.minutes)
        return `This task has run for ${minutes} minutes, past its ${limits.minutes} minute budget.`;
      return undefined;
    },
  };
}

export interface RunContext {
  readonly ownerId: string;
  readonly taskId: string;
  readonly turnId: string;
  /** The ceiling for this run, in US dollars. Always a positive, finite number. */
  readonly budgetUsd: number;
  /** What the run has spent so far, in US dollars. Never negative, never above the ceiling. */
  readonly spentUsd: number;
}

export interface RunContextInput {
  ownerId: string;
  taskId: string;
  turnId: string;
  budgetUsd: number;
  spentUsd?: number;
}

function requireId(name: string, value: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} is required.`);
  return value;
}

/**
 * Queue design (long-task): a tool handler gets who it works for, which task and turn it belongs to,
 * and the ceiling for the run, as one explicit value passed in, not read from a global variable.
 * A handler that has no context cannot run, and the value cannot be changed after it is made.
 */
export function createRunContext(input: RunContextInput): RunContext {
  const budgetUsd = input.budgetUsd;
  const spentUsd = input.spentUsd ?? 0;
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0)
    throw new Error('budgetUsd must be a positive number.');
  if (!Number.isFinite(spentUsd) || spentUsd < 0 || spentUsd > budgetUsd)
    throw new Error('spentUsd must be between 0 and the budget.');
  return Object.freeze({
    ownerId: requireId('ownerId', input.ownerId),
    taskId: requireId('taskId', input.taskId),
    turnId: requireId('turnId', input.turnId),
    budgetUsd,
    spentUsd,
  });
}

/** A new context with more spent. The old one is not changed. A spend past the ceiling is refused. */
export function recordSpend(context: RunContext, amountUsd: number): RunContext {
  if (!Number.isFinite(amountUsd) || amountUsd < 0)
    throw new Error('A spend must be zero or a positive number.');
  if (context.spentUsd + amountUsd > context.budgetUsd)
    throw new Error('This would pass the budget for the run.');
  return createRunContext({ ...context, spentUsd: context.spentUsd + amountUsd });
}

export function remainingUsd(context: RunContext): number {
  return context.budgetUsd - context.spentUsd;
}

export type ToolHandler<Input, Output> = (context: RunContext, input: Input) => Promise<Output>;

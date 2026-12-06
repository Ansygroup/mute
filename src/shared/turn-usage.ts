import type { UsageDetails } from './execution.ts';

/**
 * The agent events the tracker reads. Declared here because shared/ may only import shared/.
 * The matching AgentEvent members in ports/agent.ts are checked against it at compile time.
 */
export type TurnUsageEvent =
  | {
      type: 'model_usage';
      id: string;
      provider: string;
      model: string;
      status?: 'succeeded' | 'failed' | 'cancelled';
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      costUsd: number | null;
      estimateUsd?: number | null;
    }
  | { type: 'provider_usage'; usage: UsageDetails & { id: string; turnId?: string } }
  | { type: 'fallback'; from: string; to: string };

export interface TurnModelUsage {
  provider: string;
  model: string;
  requests: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  billedUsd: number;
  estimateUsd: number;
  unpriced: number;
}

export interface TurnUsage {
  turnId: string;
  models: TurnModelUsage[];
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  billedUsd: number;
  estimateUsd: number;
  unpriced: number;
  fallbacks: Array<{ from: string; to: string }>;
}

const count = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

export function createTurnUsageTracker(turnId: string) {
  const seen = new Set<string>();
  const models = new Map<string, TurnModelUsage>();
  const fallbacks: Array<{ from: string; to: string }> = [];
  const add = (
    provider: string,
    model: string,
    tokens: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number },
    costUsd: number | null | undefined,
    estimateUsd: number | null | undefined,
    failed: boolean,
  ) => {
    const key = `${provider}/${model}`;
    const row = models.get(key) ?? {
      provider,
      model,
      requests: 0,
      failed: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 0,
      billedUsd: 0,
      estimateUsd: 0,
      unpriced: 0,
    };
    models.set(key, row);
    const input = count(tokens.input);
    const output = count(tokens.output);
    const cacheRead = count(tokens.cacheRead);
    const cacheWrite = count(tokens.cacheWrite);
    row.requests++;
    if (failed) row.failed++;
    row.inputTokens += input;
    row.outputTokens += output;
    row.cacheReadTokens += cacheRead;
    row.cacheWriteTokens += cacheWrite;
    row.totalTokens += input + output + cacheRead + cacheWrite;
    if (typeof costUsd === 'number' && Number.isFinite(costUsd)) row.billedUsd += costUsd;
    else if (typeof estimateUsd === 'number' && Number.isFinite(estimateUsd))
      row.estimateUsd += estimateUsd;
    else row.unpriced++;
  };
  return {
    record<E extends { type: string }>(input: E): E {
      const event = input as unknown as TurnUsageEvent;
      if (event.type === 'model_usage') {
        if (seen.has(event.id)) return input;
        seen.add(event.id);
        add(
          event.provider,
          event.model,
          {
            input: event.inputTokens,
            output: event.outputTokens,
            cacheRead: event.cacheReadTokens,
            cacheWrite: event.cacheWriteTokens,
          },
          event.costUsd,
          event.estimateUsd,
          event.status === 'failed',
        );
      } else if (event.type === 'provider_usage') {
        const usage = event.usage;
        if (seen.has(usage.id) || (usage.turnId !== undefined && usage.turnId !== turnId))
          return input;
        seen.add(usage.id);
        add(
          usage.provider,
          usage.model ?? usage.operation,
          {
            input: usage.inputTokens,
            output: usage.outputTokens,
            cacheRead: usage.cacheReadTokens,
            cacheWrite: usage.cacheWriteTokens,
          },
          usage.costUsd,
          usage.estimateUsd,
          usage.status === 'failed',
        );
      } else if (event.type === 'fallback') fallbacks.push({ from: event.from, to: event.to });
      return input;
    },
    totals(): TurnUsage {
      const rows = [...models.values()].map((row) => ({ ...row }));
      const sum = (pick: (row: TurnModelUsage) => number) =>
        rows.reduce((total, row) => total + pick(row), 0);
      return {
        turnId,
        models: rows,
        inputTokens: sum((row) => row.inputTokens),
        outputTokens: sum((row) => row.outputTokens),
        totalTokens: sum((row) => row.totalTokens),
        billedUsd: sum((row) => row.billedUsd),
        estimateUsd: sum((row) => row.estimateUsd),
        unpriced: sum((row) => row.unpriced),
        fallbacks: fallbacks.map((hop) => ({ ...hop })),
      };
    },
  };
}

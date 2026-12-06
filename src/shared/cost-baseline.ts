export interface CostOperation {
  turnId: string;
  kind: 'model' | 'tool' | 'behaviour';
  name: string;
  costUsd: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export interface CostGroup {
  name: string;
  operations: number;
  costUsd: number;
  tokens: number;
}

export interface CostBaseline {
  operations: number;
  turns: number;
  totalCostUsd: number;
  totalTokens: number;
  costPerTurnUsd: number | null;
  tokensPerTurn: number | null;
  cacheShare: number | null;
  perTool: CostGroup[];
  perBehaviour: CostGroup[];
  topOperations: CostOperation[];
}

const topCount = 10;

function tokensOf(op: CostOperation): number {
  return op.inputTokens + op.outputTokens;
}

function groupBy(operations: CostOperation[], kind: CostOperation['kind']): CostGroup[] {
  const groups = new Map<string, CostGroup>();
  for (const op of operations) {
    if (op.kind !== kind) continue;
    const group = groups.get(op.name) ?? { name: op.name, operations: 0, costUsd: 0, tokens: 0 };
    group.operations += 1;
    group.costUsd += op.costUsd;
    group.tokens += tokensOf(op);
    groups.set(op.name, group);
  }
  return [...groups.values()].toSorted(
    (a, b) => b.costUsd - a.costUsd || a.name.localeCompare(b.name),
  );
}

/**
 * The measurement the saving work starts from. Pure: it only adds up the operations it is given.
 * A share or an average with nothing to divide by is null, never 0, so "no data" is not read as "free".
 */
export function costBaseline(operations: CostOperation[]): CostBaseline {
  const turns = new Set(operations.map((op) => op.turnId)).size;
  let totalCostUsd = 0;
  let totalTokens = 0;
  let input = 0;
  let cached = 0;
  for (const op of operations) {
    totalCostUsd += op.costUsd;
    totalTokens += tokensOf(op);
    input += op.inputTokens;
    cached += op.cachedInputTokens;
  }
  const topOperations = operations
    .toSorted((a, b) => b.costUsd - a.costUsd || a.turnId.localeCompare(b.turnId))
    .slice(0, topCount);
  return {
    operations: operations.length,
    turns,
    totalCostUsd,
    totalTokens,
    costPerTurnUsd: turns === 0 ? null : totalCostUsd / turns,
    tokensPerTurn: turns === 0 ? null : totalTokens / turns,
    cacheShare: input === 0 ? null : cached / input,
    perTool: groupBy(operations, 'tool'),
    perBehaviour: groupBy(operations, 'behaviour'),
    topOperations,
  };
}

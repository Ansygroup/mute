import assert from 'node:assert/strict';
import test from 'node:test';
import { costBaseline, type CostOperation } from '../src/shared/cost-baseline.ts';

function op(overrides: Partial<CostOperation>): CostOperation {
  return {
    turnId: 't1',
    kind: 'model',
    name: 'main',
    costUsd: 0.01,
    inputTokens: 100,
    cachedInputTokens: 0,
    outputTokens: 10,
    ...overrides,
  };
}

test('no operations: averages and the cache share are null, not zero', () => {
  const baseline = costBaseline([]);
  assert.equal(baseline.turns, 0);
  assert.equal(baseline.costPerTurnUsd, null);
  assert.equal(baseline.tokensPerTurn, null);
  assert.equal(baseline.cacheShare, null);
  assert.deepEqual(baseline.topOperations, []);
});

test('cost and tokens per turn use the number of distinct turns', () => {
  const baseline = costBaseline([
    op({ turnId: 't1', costUsd: 0.5 }),
    op({ turnId: 't1', costUsd: 0.25 }),
    op({ turnId: 't2', costUsd: 0.25 }),
  ]);
  assert.equal(baseline.turns, 2);
  assert.equal(baseline.totalCostUsd, 1);
  assert.equal(baseline.costPerTurnUsd, 0.5);
  assert.equal(baseline.tokensPerTurn, 165);
});

test('the cache share is the part of the input read from cache', () => {
  const baseline = costBaseline([
    op({ inputTokens: 200, cachedInputTokens: 150 }),
    op({ inputTokens: 200, cachedInputTokens: 50 }),
  ]);
  assert.equal(baseline.cacheShare, 0.5);
});

test('tools and behaviours are grouped apart, most costly first', () => {
  const baseline = costBaseline([
    op({ kind: 'tool', name: 'search', costUsd: 0.1 }),
    op({ kind: 'tool', name: 'read', costUsd: 0.3 }),
    op({ kind: 'tool', name: 'search', costUsd: 0.1 }),
    op({ kind: 'behaviour', name: 'retry', costUsd: 0.05 }),
    op({ kind: 'model', name: 'main', costUsd: 9 }),
  ]);
  assert.deepEqual(
    baseline.perTool.map((g) => [g.name, g.operations]),
    [
      ['read', 1],
      ['search', 2],
    ],
  );
  assert.deepEqual(
    baseline.perBehaviour.map((g) => g.name),
    ['retry'],
  );
});

test('the top list holds the ten most costly operations, ties broken by turn', () => {
  const ops = Array.from({ length: 12 }, (_, i) =>
    op({ turnId: `t${String(i).padStart(2, '0')}`, costUsd: i === 11 ? 5 : 1 }),
  );
  const top = costBaseline(ops).topOperations;
  assert.equal(top.length, 10);
  assert.equal(top[0]?.turnId, 't11');
  assert.deepEqual(
    top.slice(1).map((o) => o.turnId),
    ['t00', 't01', 't02', 't03', 't04', 't05', 't06', 't07', 't08'],
  );
});

test('the input list is not changed', () => {
  const ops = [op({ costUsd: 1 }), op({ costUsd: 2 })];
  costBaseline(ops);
  assert.deepEqual(
    ops.map((o) => o.costUsd),
    [1, 2],
  );
});

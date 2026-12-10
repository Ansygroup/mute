import assert from 'node:assert/strict';
import test from 'node:test';
import { modelContext } from '../src/providers/pi/context.ts';
import { fitFixedOverhead } from '../src/providers/pi/compression.ts';

// The numbers the tool fit used while it shared the compaction settings. They must not move.
const before = (window: number) => ({
  reserveTokens: Math.max(16_384, window - 256_000),
  keepRecentTokens: Math.max(0, Math.round(Math.min(256_000, window - 16_384) / 3)),
});

const tools = [
  { name: 'send_message', description: 'x'.repeat(400), parameters: { a: 1 } },
  { name: 'browser_run', description: 'y'.repeat(2_000), parameters: { b: 2 } },
  { name: 'read', description: 'z'.repeat(900), parameters: { c: 3 } },
];

for (const window of [128_000, 200_000, 1_000_000]) {
  test(`the tool fit keeps its numbers on a ${window} window`, () => {
    const budget = modelContext({
      provider: 'test',
      id: 'test',
      contextWindow: window,
      maxTokens: 8_192,
    });
    assert.deepEqual(budget.toolBudget, before(window));
    const old = fitFixedOverhead(window, before(window), 'system', tools, ['send_message']);
    const now = fitFixedOverhead(window, budget.toolBudget, 'system', tools, ['send_message']);
    assert.deepEqual(now, old);
  });
}

test('the compaction threshold is no longer the model window', () => {
  const budget = modelContext({
    provider: 'test',
    id: 'test',
    contextWindow: 128_000,
    maxTokens: 8_192,
  });
  assert.equal(budget.compaction.reserveTokens, 128_000);
  assert.ok(budget.compaction.keepRecentTokens < before(128_000).keepRecentTokens);
});

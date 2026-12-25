import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetLevel, budgetLine, type BudgetUnits } from '../src/shared/budget.ts';

const units = (toolUsed: number, toolLimit = 100): BudgetUnits => ({
  toolCalls: { used: toolUsed, limit: toolLimit },
  tokens: { used: 41_000, limit: 120_000, cacheWeighted: true },
  wallTimeMs: { used: 180_000, limit: 600_000 },
  providerQuota: [
    {
      provider: 'groq',
      unit: 'requests_day',
      used: 63,
      limit: 100,
      resetsAt: '00:00 UTC',
      source: 'local_counter',
    },
    {
      provider: 'mystery',
      unit: 'requests_day',
      used: 'unknown',
      limit: 'unknown',
      source: 'unknown',
    },
  ],
  browserSessions: { used: 1, limit: 2 },
  perceptionChars: { used: 0, limit: 40_000 },
});

test('threshold boundaries classify as specified', () => {
  assert.equal(budgetLevel(units(69)), 'normal');
  assert.equal(budgetLevel(units(70)), 'prefer_deterministic');
  assert.equal(budgetLevel(units(85)), 'verify_first');
  assert.equal(budgetLevel(units(95)), 'wrap_up');
  assert.equal(budgetLevel(units(100)), 'exhausted');
});

test('budget line shows real units and unknown quota as unknown, never zero', () => {
  const line = budgetLine(units(7, 30));
  assert.match(line, /tools 7\/30/);
  assert.match(line, /tokens 41k\/120k/);
  assert.match(line, /groq requests\/day 63\/100 \(local_counter, resets 00:00 UTC\)/);
  assert.match(line, /mystery requests\/day unknown \(unknown\)/);
  assert.doesNotMatch(line, /mystery requests\/day 0/);
});

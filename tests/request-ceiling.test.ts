import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUEST_HARD_LIMIT,
  requestTargetShare,
  summariseAtCharacters,
  needsSummary,
  historyBudget,
} from '../src/shared/request-ceiling.ts';

test('the summarising trigger is the same number the request guard aims at', () => {
  assert.equal(REQUEST_HARD_LIMIT, 16_000);
  assert.equal(requestTargetShare, 0.92);
  assert.equal(summariseAtCharacters, Math.floor(REQUEST_HARD_LIMIT * requestTargetShare));
  assert.equal(summariseAtCharacters, 14_720);
});

test('a measured request over the trigger asks for a summary, one at it does not', () => {
  assert.equal(needsSummary(undefined), false);
  assert.equal(needsSummary(summariseAtCharacters), false);
  assert.equal(needsSummary(summariseAtCharacters + 1), true);
  assert.equal(needsSummary(40_000), true);
});

test('the four request parts add up to the size a request is fitted to', async () => {
  const { requestPartBudget, requestPartsTotal, summariseAtCharacters } =
    await import('../src/shared/request-ceiling.ts');
  assert.equal(requestPartsTotal, 14_700);
  assert.ok(requestPartsTotal <= summariseAtCharacters, 'the parts fit inside the fitted size');
  assert.equal(requestPartBudget.memory, 1_500, 'memory is 1,500 characters');
  assert.equal(requestPartBudget.history, 5_100);
});

test('the history budget is what the fitted request leaves after the parts that never drop', () => {
  // Measured on a real turn at main 0609df32: the declared tools were 9,948 characters and
  // The system message 6,114 against the 16,000 ceiling, so the fixed parts alone came to
  // 16,062 and history had nothing to spend.
  assert.equal(historyBudget({ system: 6_114, tools: 9_948, message: 617 }), 0);
  // The planned split: the fitted size minus the system, tool and memory blocks.
  assert.equal(historyBudget({ system: 5_800, tools: 2_300, memory: 1_500, message: 0 }), 5_100);
});

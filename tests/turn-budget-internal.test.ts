// An internal model call must never be the thing that spends the answer's last slot.
//
// Measured 2026-12-31 on the keyless road: a turn's first call was the context summariser, it took
// the one call the free tier allows, and the owner's question was never asked of a model. The turn
// then told them "This turn made 2 model calls and the free tier allows 1", which is true and
// useless: the work that spent the slot was not theirs.
//
// These cases pin the ordering. If a future change lets compaction or memory-select draw on the
// answer's allowance again, the second case fails.

import assert from 'node:assert/strict';
import test from 'node:test';
import { TurnCallCapExceeded, turnCallBudget } from '../src/shared/turn-budget.ts';

test('an internal call cannot spend a free-tier turn’s only answer slot', () => {
  const budget = turnCallBudget(1, undefined, undefined, 0);
  assert.throws(() => budget.spend('internal'), TurnCallCapExceeded);
  assert.equal(budget.calls, 0, 'a refused internal call does not count as an answer call');
  budget.spend('answer');
  assert.equal(budget.calls, 1);
});

test('the answer still gets its slot after internal work has used its own', () => {
  const budget = turnCallBudget(1, undefined, undefined, 1);
  budget.spend('internal');
  budget.spend('answer');
  assert.equal(budget.calls, 1);
  assert.equal(budget.internalCalls, 1);
  assert.throws(() => budget.spend('internal'), TurnCallCapExceeded);
});

test('an internal refusal does not blame the model or ask for a key', () => {
  const budget = turnCallBudget(1, undefined, undefined, 0);
  try {
    budget.spend('internal');
    assert.fail('expected the internal allowance to refuse');
  } catch (error) {
    const message = (error as Error).message;
    assert.doesNotMatch(message, /model calls/i);
    assert.doesNotMatch(message, /add a key/i);
    assert.match(message, /try again|again in a moment|Send the request again/i);
  }
});

test('the answer cap is still enforced, and still names the count', () => {
  const budget = turnCallBudget(1, undefined, undefined, 1);
  budget.spend('internal');
  budget.spend('answer');
  assert.throws(
    () => budget.spend('answer'),
    (error: unknown) =>
      error instanceof TurnCallCapExceeded &&
      !error.internal &&
      /free tier allows 1/.test((error as Error).message),
  );
});

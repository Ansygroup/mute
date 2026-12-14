import assert from 'node:assert/strict';
import test from 'node:test';
import { TurnCallCapExceeded, turnCallBudget } from '../src/shared/turn-budget.ts';

test('a capped turn counts every attempt and refuses the one past the cap', () => {
  const budget = turnCallBudget(1);
  budget.spend();
  assert.equal(budget.calls, 1);
  const thrown = (() => {
    try {
      budget.spend();
      return undefined;
    } catch (error) {
      return error;
    }
  })();
  assert.ok(thrown instanceof TurnCallCapExceeded);
  assert.equal(thrown.calls, 2);
  assert.equal(thrown.cap, 1);
  // The owner reads this line, so it has to name both numbers rather than say "rate limited".
  assert.match(thrown.message, /made 2 model calls and the free tier allows 1/);
});

test('a turn with no cap is not stopped, and it still counts', () => {
  const budget = turnCallBudget(Number.POSITIVE_INFINITY);
  for (let call = 0; call < 9; call += 1) budget.spend();
  assert.equal(budget.calls, 9);
});

test('the count a refused turn reports is the number of attempts it made, not the cap', () => {
  const budget = turnCallBudget(2);
  budget.spend();
  budget.spend();
  assert.throws(
    () => budget.spend(),
    (error: unknown) => {
      assert.ok(error instanceof TurnCallCapExceeded);
      assert.equal(error.calls, 3);
      return true;
    },
  );
});

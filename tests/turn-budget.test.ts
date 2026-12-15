import assert from 'node:assert/strict';
import test from 'node:test';
import { turnCallBudget } from '../src/shared/turn-budget.ts';

test('a cap reached after a workspace failure names the workspace, not the call count', () => {
  // Measured 2026-12-15: the workspace could not start a command (`spawn docker EACCES`), the model
  // Was asked again, and the owner read "This turn made 2 model calls and the free tier allows 1",
  // Which sends them to Settings for a key that would not have helped.
  const budget = turnCallBudget(1, () => 'its command stream failed (spawn docker EACCES).');
  budget.spend();
  assert.throws(
    () => budget.spend(),
    (error: Error) => {
      assert.match(error.message, /The workspace failed first/);
      assert.match(error.message, /spawn docker EACCES/);
      assert.doesNotMatch(error.message, /made 2 model calls/);
      return true;
    },
  );
});

test('without a workspace failure the message still counts the calls', () => {
  const budget = turnCallBudget(1);
  budget.spend();
  assert.throws(() => budget.spend(), /made 2 model calls and the free tier allows 1/);
});

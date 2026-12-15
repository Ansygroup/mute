import assert from 'node:assert/strict';
import test from 'node:test';
import { turnCallBudget } from '../src/shared/turn-budget.ts';
import {
  limitMessage,
  limitSince,
  noteProviderLimit,
  providerLimits,
} from '../src/shared/provider-limit.ts';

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

test('a cap reached after a provider 429 names the provider and the wait', () => {
  // Measured 2026-12-15: four Groq 429s in twenty-three seconds (per-minute tokens) were reported
  // To the owner as "This turn made 2 model calls and the free tier allows 1".
  const baseline = providerLimits().count;
  noteProviderLimit({ provider: 'groq-20b', model: 'openai/gpt-oss-20b', retryAfterMs: 183_000 });
  const budget = turnCallBudget(1, undefined, () => {
    const limit = limitSince(baseline);
    return limit ? limitMessage(limit) : undefined;
  });
  budget.spend();
  assert.throws(
    () => budget.spend(),
    (error: Error) => {
      assert.match(error.message, /groq-20b/);
      assert.match(error.message, /429/);
      assert.match(error.message, /183 seconds/);
      assert.doesNotMatch(error.message, /made 2 model calls/);
      return true;
    },
  );
});

test('a limit from before the turn started is not blamed on this turn', () => {
  const baseline = providerLimits().count;
  const budget = turnCallBudget(1, undefined, () => {
    const limit = limitSince(baseline);
    return limit ? limitMessage(limit) : undefined;
  });
  budget.spend();
  assert.throws(() => budget.spend(), /made 2 model calls and the free tier allows 1/);
});

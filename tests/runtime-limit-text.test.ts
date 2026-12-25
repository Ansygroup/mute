import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeLimitText, stopReasonText } from '../src/shared/failure-text.ts';

/*
 * The sentence names the limit the code enforces, because it is handed the limit rather than
 * carrying a number of its own. A sentence with its own number is how a record says thirty minutes
 * for a turn the code stopped at five.
 */
test('the runtime limit sentence states the limit it is given', () => {
  assert.equal(
    runtimeLimitText(30 * 60_000),
    'This turn reached its 30-minute runtime limit and was stopped.',
  );
  assert.equal(
    runtimeLimitText(60_000),
    'This turn reached its 1-minute runtime limit and was stopped.',
  );
  assert.equal(
    runtimeLimitText(45 * 60_000),
    'This turn reached its 45-minute runtime limit and was stopped.',
  );
});

test('a recorded clock stop is the only reason this text speaks for', () => {
  assert.equal(stopReasonText('runtime_limit', 30 * 60_000), runtimeLimitText(30 * 60_000));
  assert.equal(stopReasonText(null, 30 * 60_000), undefined);
  assert.equal(stopReasonText(undefined, 30 * 60_000), undefined);
  assert.equal(stopReasonText('circles', 30 * 60_000), undefined);
});

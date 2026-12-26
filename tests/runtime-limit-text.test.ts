import assert from 'node:assert/strict';
import test from 'node:test';
import {
  runtimeLimitNotice,
  runtimeLimitText,
  stopNoticeReason,
  stopReasonText,
} from '../src/shared/failure-text.ts';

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

/*
 * The notice is the one place a scheduled run talks to the person. A run the clock stopped must not
 * be described there as one that stopped partway because Mute was closed - the row would say one
 * thing and the notice another, about the same run.
 */
test('a clock stop is described the same way in the notice as on the row', () => {
  assert.equal(
    runtimeLimitNotice(30 * 60_000),
    'It reached its 30-minute runtime limit and was stopped.',
  );
  assert.doesNotMatch(runtimeLimitNotice(30 * 60_000), /closed or restarted|paused/);
  assert.equal(stopNoticeReason('runtime_limit', 30 * 60_000), runtimeLimitNotice(30 * 60_000));
  assert.equal(stopNoticeReason(null, 30 * 60_000), undefined);
});

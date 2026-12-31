/*
 * A turn that gave up is not a turn that finished, and the analytics event is where the difference
 * is counted.
 *
 * The row keeps `succeeded` because the status is what the thread shows and changing it is a
 * consumer question. So the ending rides beside the status in `stop_cause`, and the event reads it
 * from there. Without the name the count folds a give-up into the successes, which is the one thing
 * the event exists to prevent.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { turnOutcomeOf } from '../src/server/thread.ts';
import { analyticsEvent } from '../src/server/analytics-events.ts';

test('a give-up is counted as a give-up, not as a success', () => {
  assert.equal(turnOutcomeOf('succeeded', true), 'gave_up');
  // The other half, so the case cannot pass by calling every success a give-up.
  assert.equal(turnOutcomeOf('succeeded', false), 'succeeded');
  // A give-up mark on a turn that failed is not a give-up: the failure is the ending.
  assert.equal(turnOutcomeOf('failed', true), 'failed');
  assert.equal(turnOutcomeOf('waiting', false), 'waiting_user');
  assert.equal(turnOutcomeOf('cancelled', false), 'cancelled');
});

test('the event schema accepts the new ending and still refuses a made-up one', () => {
  const event = (outcome: string) => ({
    event: 'turn_completed',
    properties: {
      outcome,
      result: 'gave_up',
      duration_ms: 1,
      source: 'user',
      channel: 'web',
      background: false,
      work_type: 'immediate',
      owner_requested: true,
    },
  });
  assert.equal(analyticsEvent.safeParse(event('gave_up')).success, true);
  assert.equal(analyticsEvent.safeParse(event('gave_up_later')).success, false);
});

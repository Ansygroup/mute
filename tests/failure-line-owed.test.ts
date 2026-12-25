import assert from 'node:assert/strict';
import test from 'node:test';
import { failureLineOwed } from '../src/server/turn-chain.ts';

/*
 * A failed turn's line is owed to the owner unless the turn was a chat reply they have since left
 * behind. A resumed turn carries no work of its own, and it used to be judged as a chat reply: its
 * line was dropped whenever the owner had said anything since, so the turn failed with nothing
 * said at all.
 */

test('a chat turn with no work is not owed once the owner has moved on', () => {
  assert.equal(failureLineOwed({ source: 'user' }), false);
  assert.equal(failureLineOwed({ source: 'event' }), false);
});

test('a resumed turn is owed whatever the owner has said since', () => {
  assert.equal(failureLineOwed({ source: 'resume' }), true);
  assert.equal(failureLineOwed({ source: 'resume', work: null, task_id: null }), true);
});

test('work is owed its outcome', () => {
  assert.equal(failureLineOwed({ source: 'schedule', work: 'Read the board' }), true);
  assert.equal(failureLineOwed({ source: 'task', task_id: 'task-1' }), true);
});

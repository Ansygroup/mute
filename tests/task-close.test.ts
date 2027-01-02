import assert from 'node:assert/strict';
import test from 'node:test';
import { closeDeclinedReason } from '../src/shared/task-close.ts';

const open = {
  state: 'open',
  applied_revision: 1,
  revision: 1,
  waiting_for: [],
  next_check: null,
};

test('a turn with no task says so rather than nothing', () => {
  assert.equal(closeDeclinedReason(undefined), 'no_task');
  assert.equal(closeDeclinedReason({ ...open, state: null }), 'no_task');
});

test('a task that is no longer open is named by its own state', () => {
  assert.equal(closeDeclinedReason({ ...open, state: 'done' }), 'task_done');
  assert.equal(closeDeclinedReason({ ...open, state: 'cancelled' }), 'task_cancelled');
});

test('a revision the turn never applied is refused by name', () => {
  assert.equal(
    closeDeclinedReason({ ...open, applied_revision: 1, revision: 2 }),
    'revision_not_applied',
  );
});

test('a task still waiting on the owner is not closed', () => {
  assert.equal(
    closeDeclinedReason({ ...open, waiting_for: [{ kind: 'reply', id: 'synthetic' }] }),
    'still_waiting',
  );
});

test('a task whose next check is in the future is not closed yet', () => {
  const later = new Date(Date.now() + 60_000);
  assert.equal(closeDeclinedReason({ ...open, next_check: later }), 'next_check_in_future');
});

test('a next check already due does not stand in the way', () => {
  const past = new Date(Date.now() - 60_000);
  assert.equal(closeDeclinedReason({ ...open, next_check: past }), 'condition_not_met');
});

test('a condition the naming does not know is reported as unknown rather than as success', () => {
  assert.equal(closeDeclinedReason(open), 'condition_not_met');
});

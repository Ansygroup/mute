import assert from 'node:assert/strict';
import test from 'node:test';
import { limitRecord, newRecords } from '../src/shared/limit-record.ts';

const first = limitRecord('task-1', 'budget', 'Tool call budget of 200 reached.', 1_000);

test('a record carries the task, the limit, the reason and the time', () => {
  assert.deepEqual(first, {
    taskId: 'task-1',
    limit: 'budget',
    reason: 'Tool call budget of 200 reached.',
    at: 1_000,
  });
});

test('a record without a task or a reason is refused', () => {
  assert.throws(() => limitRecord(' ', 'budget', 'x', 0), /task/);
  assert.throws(() => limitRecord('task-1', 'budget', '  ', 0), /reason/);
});

test('the same limit on the same task is recorded once', () => {
  const again = limitRecord('task-1', 'budget', 'Tool call budget of 200 reached.', 2_000);
  assert.deepEqual(newRecords([first], [again]), []);
});

test('a different reason or a different limit is a new state and gets its own record', () => {
  const otherReason = limitRecord('task-1', 'budget', 'Minute budget of 60 reached.', 2_000);
  const otherLimit = limitRecord('task-1', 'egress', 'Tool call budget of 200 reached.', 2_000);
  assert.equal(newRecords([first], [otherReason]).length, 1);
  assert.equal(newRecords([first], [otherLimit]).length, 1);
});

test('the same limit on another task is its own record', () => {
  const otherTask = limitRecord('task-2', 'budget', 'Tool call budget of 200 reached.', 2_000);
  assert.equal(newRecords([first], [otherTask]).length, 1);
});

test('a repeated record inside one batch is kept once and the order is kept', () => {
  const second = limitRecord('task-1', 'output', 'Output capped at 1 MB.', 1_500);
  const added = newRecords([], [second, first, second]);
  assert.deepEqual(
    added.map((record) => record.limit),
    ['output', 'budget'],
  );
});

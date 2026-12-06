import assert from 'node:assert/strict';
import test from 'node:test';
import { childrenOf, survivors } from '../src/shared/process-cleanup.ts';

const tracked = [
  { pid: 12, taskId: 'task-1' },
  { pid: 9, taskId: 'task-1' },
  { pid: 30, taskId: 'task-2' },
];

test('the children of a task are listed in order', () => {
  assert.deepEqual(childrenOf(tracked, 'task-1'), [9, 12]);
  assert.deepEqual(childrenOf(tracked, 'task-3'), []);
});

test('a child still alive after its task ended is a survivor', () => {
  assert.deepEqual(survivors(tracked, [12, 30], ['task-1']), [12]);
  assert.deepEqual(survivors(tracked, [12, 9, 30], ['task-1', 'task-2']), [9, 12, 30]);
});

test('a child of a task that is still running is not a survivor', () => {
  assert.deepEqual(survivors(tracked, [30], ['task-1']), []);
  assert.deepEqual(survivors(tracked, [30], []), []);
});

test('a child that already exited is not a survivor', () => {
  assert.deepEqual(survivors(tracked, [], ['task-1']), []);
});

test('an unknown pid and a repeated pid change nothing', () => {
  assert.deepEqual(survivors([...tracked, { pid: 77, taskId: 'task-1' }], [77], ['task-1']), [77]);
  assert.deepEqual(
    survivors([...tracked, { pid: 12, taskId: 'task-1' }], [12, 12], ['task-1']),
    [12],
  );
});

test('nothing tracked means nothing to kill', () => {
  assert.deepEqual(survivors([], [1, 2], ['task-1']), []);
  assert.deepEqual(childrenOf([], 'task-1'), []);
});

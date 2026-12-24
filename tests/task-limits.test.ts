import assert from 'node:assert/strict';
import test from 'node:test';
import { taskHasNoNetwork, taskLimits } from '../src/shared/task-limits.ts';

test('a task that declared no tool reaching out has no network in its sandbox', () => {
  assert.equal(taskHasNoNetwork(['edit', 'read']), true);
  assert.equal(taskLimits(['edit', 'read']).network, false);
});

test('a task that declared a tool that reaches out keeps its network', () => {
  assert.equal(taskHasNoNetwork(['edit', 'browser']), false);
  assert.equal(taskLimits(['edit', 'browser']).network, true);
});

test('a task that declared no list at all keeps the default sandbox', () => {
  assert.equal(taskHasNoNetwork(undefined), false);
  assert.equal(taskLimits(undefined).network, true);
});

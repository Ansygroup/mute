import assert from 'node:assert/strict';
import test from 'node:test';
import { createTaskBudget, defaultTaskBudget } from '../src/runtime/task-budget.ts';

test('the default task budget is 200 tool calls and 60 minutes', () => {
  assert.deepEqual(defaultTaskBudget, { toolCalls: 200, minutes: 60 });
});

test('the budget stops the task at its tool call limit', () => {
  const clock = 0;
  const budget = createTaskBudget({ toolCalls: 2, minutes: 60 }, () => clock);
  assert.equal(budget.exceeded(), undefined);
  budget.spend();
  assert.equal(budget.exceeded(), undefined);
  budget.spend();
  assert.match(budget.exceeded() ?? '', /used its 2 tool calls/);
});

test('the budget stops a task that runs past its minutes', () => {
  let clock = 0;
  const budget = createTaskBudget({ toolCalls: 100, minutes: 5 }, () => clock);
  clock = 5 * 60_000 - 1;
  assert.equal(budget.exceeded(), undefined);
  clock = 5 * 60_000;
  assert.match(budget.exceeded() ?? '', /run for 5 minutes/);
});

test('a budget with no limits passed uses the defaults', () => {
  let clock = 0;
  const budget = createTaskBudget(undefined, () => clock);
  for (let call = 0; call < 199; call += 1) budget.spend();
  assert.equal(budget.exceeded(), undefined);
  budget.spend();
  assert.match(budget.exceeded() ?? '', /used its 200 tool calls/);
});

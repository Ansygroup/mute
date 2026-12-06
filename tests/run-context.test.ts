import assert from 'node:assert/strict';
import test from 'node:test';
import { createRunContext, recordSpend, remainingUsd } from '../src/shared/run-context.ts';

const base = { ownerId: 'owner-1', taskId: 'task-1', turnId: 'turn-1', budgetUsd: 2 };

test('a context carries the owner, task, turn and ceiling', () => {
  const context = createRunContext(base);
  assert.deepEqual(context, { ...base, spentUsd: 0 });
  assert.equal(remainingUsd(context), 2);
});

test('an empty id is refused', () => {
  for (const key of ['ownerId', 'taskId', 'turnId'] as const)
    assert.throws(
      () => createRunContext({ ...base, [key]: '  ' }),
      new RegExp(`${key} is required`),
    );
});

test('a ceiling that is zero, negative or not a number is refused', () => {
  for (const budgetUsd of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
    assert.throws(() => createRunContext({ ...base, budgetUsd }), /budgetUsd/);
});

test('the spent amount must sit between zero and the ceiling', () => {
  assert.throws(() => createRunContext({ ...base, spentUsd: -0.1 }), /spentUsd/);
  assert.throws(() => createRunContext({ ...base, spentUsd: 2.5 }), /spentUsd/);
  assert.equal(createRunContext({ ...base, spentUsd: 2 }).spentUsd, 2);
});

test('the context cannot be changed after it is made', () => {
  const context = createRunContext(base);
  assert.throws(() => {
    (context as { ownerId: string }).ownerId = 'someone-else';
  }, TypeError);
});

test('recording a spend returns a new context and leaves the old one alone', () => {
  const first = createRunContext(base);
  const second = recordSpend(first, 0.5);
  assert.equal(first.spentUsd, 0);
  assert.equal(second.spentUsd, 0.5);
  assert.equal(remainingUsd(second), 1.5);
});

test('a spend past the ceiling or a bad amount is refused', () => {
  const context = createRunContext({ ...base, spentUsd: 1.5 });
  assert.throws(() => recordSpend(context, 0.6), /pass the budget/);
  assert.throws(() => recordSpend(context, -1), /zero or a positive/);
  assert.throws(() => recordSpend(context, Number.NaN), /zero or a positive/);
  assert.equal(recordSpend(context, 0.5).spentUsd, 2);
});

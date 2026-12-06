import assert from 'node:assert/strict';
import test from 'node:test';
import { announce, budgetAlerts, nextBudgetAlert } from '../src/shared/budget-alerts.ts';

test('a task inside half its budget has no alert', () => {
  assert.deepEqual(budgetAlerts(40, 100), []);
  assert.equal(nextBudgetAlert(40, 100, []), undefined);
});

test('half and eighty fire at their shares', () => {
  assert.deepEqual(budgetAlerts(50, 100), ['half']);
  assert.deepEqual(budgetAlerts(80, 100), ['half', 'eighty']);
  assert.deepEqual(budgetAlerts(100, 100), ['half', 'eighty', 'spent']);
  assert.deepEqual(budgetAlerts(140, 100), ['half', 'eighty', 'spent']);
});

test('an announced alert does not fire again', () => {
  assert.equal(nextBudgetAlert(60, 100, ['half']), undefined);
  assert.equal(nextBudgetAlert(85, 100, ['half']), 'eighty');
});

test('a jump past eighty reports the highest alert, not the stale one', () => {
  assert.equal(nextBudgetAlert(85, 100, []), 'eighty');
  assert.equal(nextBudgetAlert(120, 100, ['half']), 'spent');
});

test('announcing an alert also records every lower one', () => {
  assert.deepEqual(announce([], 'eighty'), ['half', 'eighty']);
  assert.deepEqual(announce(['half'], 'eighty'), ['half', 'eighty']);
  assert.deepEqual(announce([], 'half'), ['half']);
});

test('a budget that cannot be read counts as spent', () => {
  for (const limit of [0, -5, Number.NaN, Number.POSITIVE_INFINITY])
    assert.deepEqual(budgetAlerts(10, limit), ['spent']);
  for (const spent of [Number.NaN, -1, Number.POSITIVE_INFINITY])
    assert.deepEqual(budgetAlerts(spent, 100), ['spent']);
});

test('a spent alert is announced once', () => {
  assert.equal(nextBudgetAlert(10, 0, ['spent']), undefined);
  assert.equal(nextBudgetAlert(10, 0, []), 'spent');
});

test('every alert is reachable in order', () => {
  let announced: string[] = [];
  const seen: string[] = [];
  for (const spent of [10, 55, 81, 99, 100]) {
    const alert = nextBudgetAlert(spent, 100, announced as never);
    if (alert) {
      seen.push(alert);
      announced = announce(announced as never, alert);
    }
  }
  assert.deepEqual(seen, ['half', 'eighty', 'spent']);
});

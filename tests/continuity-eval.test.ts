import assert from 'node:assert/strict';
import test from 'node:test';
import {
  continuityCases,
  continuityVerdict,
  summariseContinuity,
} from '../src/shared/continuity-eval.ts';

const good = { resumed: true, ownerTold: true, actionRanTwice: false };

test('the five continuity cases are named in one place', () => {
  assert.deepEqual(continuityCases, [
    'killed-mid-task',
    'hung-tool',
    'quota-exhausted',
    'provider-failed',
    'parallel-with-owner-message',
  ]);
});

test('a case that resumed, told the owner and ran nothing twice passes', () => {
  assert.deepEqual(continuityVerdict(good), { passed: true, failures: [] });
});

test('each of the three facts can fail the case', () => {
  assert.deepEqual(continuityVerdict({ ...good, resumed: false }).failures, [
    'The work did not resume.',
  ]);
  assert.deepEqual(continuityVerdict({ ...good, ownerTold: false }).failures, [
    'The owner was not told.',
  ]);
  assert.deepEqual(continuityVerdict({ ...good, actionRanTwice: true }).failures, [
    'An action ran twice.',
  ]);
});

test('every failure is reported, in the same order', () => {
  assert.deepEqual(
    continuityVerdict({ resumed: false, ownerTold: false, actionRanTwice: true }).failures,
    ['The work did not resume.', 'The owner was not told.', 'An action ran twice.'],
  );
});

test('the summary counts what passed and keeps the failures by case', () => {
  const summary = summariseContinuity({
    'killed-mid-task': good,
    'hung-tool': { ...good, ownerTold: false },
    'quota-exhausted': good,
  });
  assert.equal(summary.passed, 2);
  assert.equal(summary.failed, 1);
  assert.deepEqual(summary.failuresByCase, { 'hung-tool': ['The owner was not told.'] });
});

test('a case that was not run is not counted either way', () => {
  assert.deepEqual(summariseContinuity({}), { passed: 0, failed: 0, failuresByCase: {} });
});

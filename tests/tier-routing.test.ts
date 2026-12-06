import assert from 'node:assert/strict';
import test from 'node:test';
import { planIsRunnable, routeTask, stepsWithoutChecks } from '../src/shared/tier-routing.ts';

const small = { small: true, sensitive: false };
const sensitive = { small: true, sensitive: true };

test('the planner and the reviewer keep the strong model', () => {
  for (const role of ['planner', 'reviewer'] as const)
    assert.deepEqual(routeTask(role, small), {
      tier: 'strong',
      why: 'plans-and-reviews-need-the-strong-model',
    });
});

test('a small plain ticket runs on a free tier', () => {
  assert.deepEqual(routeTask('executor', small), {
    tier: 'free',
    why: 'small-task-on-a-free-tier',
  });
});

test('private data, money or critical code never reaches a free tier', () => {
  const decision = routeTask('executor', sensitive);
  assert.equal(decision.tier, 'cheap');
  assert.equal(decision.why, 'never-free');
});

test('a ticket that is not small stays on the strong model', () => {
  assert.deepEqual(routeTask('executor', { small: false, sensitive: false }), {
    tier: 'strong',
    why: 'not-small-enough',
  });
});

test('a step with no check is reported', () => {
  assert.deepEqual(
    stepsWithoutChecks([
      { id: 'a', check: 'npm test passes' },
      { id: 'b', check: '   ' },
      { id: 'c', check: '' },
    ]),
    ['b', 'c'],
  );
});

test('a plan runs only when every step is checkable', () => {
  assert.equal(planIsRunnable([{ id: 'a', check: 'npm test passes' }]), true);
  assert.equal(
    planIsRunnable([
      { id: 'a', check: 'npm test passes' },
      { id: 'b', check: '' },
    ]),
    false,
  );
});

test('an empty plan does not run', () => {
  assert.equal(planIsRunnable([]), false);
});

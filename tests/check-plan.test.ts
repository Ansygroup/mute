import assert from 'node:assert/strict';
import test from 'node:test';
import { planChecks, stampSources } from '../src/shared/check-plan.ts';

const hour = 3_600_000;

test('a run with no earlier check checks every source in one call', () => {
  assert.deepEqual(planChecks(undefined, { b: '1', a: '1' }, 0, hour), {
    check: true,
    sources: ['a', 'b'],
    why: 'never-checked',
  });
});

test('only the changed sources are checked', () => {
  assert.deepEqual(
    planChecks({ versions: { a: '1', b: '1' }, at: 0 }, { a: '1', b: '2' }, 10, hour),
    { check: true, sources: ['b'], why: 'changed' },
  );
});

test('nothing changed and the last check is recent: no call', () => {
  assert.deepEqual(planChecks({ versions: { a: '1' }, at: 0 }, { a: '1' }, hour, hour), {
    check: false,
  });
});

test('nothing changed but the last check is old: check again', () => {
  assert.deepEqual(planChecks({ versions: { a: '1' }, at: 0 }, { a: '1' }, hour + 1, hour), {
    check: true,
    sources: ['a'],
    why: 'too-old',
  });
});

test('a bad age limit never skips', () => {
  for (const limit of [Number.NaN, -1])
    assert.equal(planChecks({ versions: { a: '1' }, at: 0 }, { a: '1' }, 1, limit).check, true);
});

test('a new source counts as a change', () => {
  assert.deepEqual(planChecks({ versions: { a: '1' }, at: 0 }, { a: '1', b: '1' }, 10, hour), {
    check: true,
    sources: ['b'],
    why: 'changed',
  });
});

test('no sources at all means no call', () => {
  assert.deepEqual(planChecks(undefined, {}, 0, hour), { check: false });
});

test('stamping sorts the ids and keeps the last entry for a repeated id', () => {
  assert.deepEqual(
    stampSources([
      { id: 'b', version: '2' },
      { id: 'a', version: '1' },
      { id: 'b', version: '3' },
    ]),
    { a: '1', b: '3' },
  );
});

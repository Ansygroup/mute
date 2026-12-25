import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ceilingFor,
  ceilingsFrom,
  ranSeconds,
  timeoutsFrom,
} from '../scripts/judge-cancelled-timeouts.mjs';

// The rule this module implements is arithmetic, so the cases are arithmetic too: a cancelled job
// that ran to within a minute of its ceiling is a timeout, and one cancelled earlier is a push that
// superseded it. The last case is the one that matters most - it reads the real workflow, so a
// parser that stops matching its own file fails here instead of silently judging nothing.

const workflow = `
name: check
on:
  pull_request:
jobs:
  scope:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - run: echo scope
  check-shard:
    name: check-shard (\${{ matrix.shard }}/3)
    runs-on: ubuntu-latest
    timeout-minutes: 25
    steps:
      - run: echo shard
  unlimited:
    runs-on: ubuntu-latest
    steps:
      - run: echo no ceiling
`;

test('the walk reads every job ceiling and the name GitHub reports for it', () => {
  const ceilings = ceilingsFrom(workflow);
  assert.equal(ceilings.get('scope'), 5);
  assert.equal(ceilings.get('check-shard (${{ matrix.shard }}/3)'), 25);
  assert.equal(ceilings.has('unlimited'), false, 'a job with no ceiling is not given one');
});

test('a matrix job is matched by the static part of its name', () => {
  const ceilings = ceilingsFrom(workflow);
  assert.equal(ceilingFor('check-shard (2/3)', ceilings), 25);
  assert.equal(ceilingFor('scope', ceilings), 5);
  assert.equal(ceilingFor('a job nobody declared', ceilings), null);
});

test('a job GitHub never started has no duration', () => {
  assert.equal(ranSeconds({ started_at: null, completed_at: null }), null);
  assert.equal(ranSeconds({ started_at: '2026-12-25T19:00:00Z', completed_at: null }), null);
  assert.equal(
    ranSeconds({ started_at: '2026-12-25T19:00:00Z', completed_at: '2026-12-25T19:00:30Z' }),
    30,
  );
});

const jobs = (
  conclusion: string,
  startedAt: string | null,
  completedAt: string | null,
  name = 'check-shard (1/3)',
) => [{ name, conclusion, started_at: startedAt, completed_at: completedAt }];

test('a cancel one second before the grace boundary is a superseded push, not a timeout', () => {
  const ceilings = ceilingsFrom(workflow);
  // 25 minutes is 1500 seconds; the grace is 60, so 1439 is the last second that is not a timeout.
  const before = jobs('cancelled', '2026-12-25T19:00:00Z', '2026-12-25T19:23:59Z');
  assert.deepEqual(timeoutsFrom(before, ceilings), []);
  const at = jobs('cancelled', '2026-12-25T19:00:00Z', '2026-12-25T19:24:00Z');
  assert.equal(timeoutsFrom(at, ceilings).length, 1);
  assert.equal(timeoutsFrom(at, ceilings)[0].ceilingMinutes, 25);
});

test('a job that ran past its ceiling is a timeout, which is the case that made this exist', () => {
  const ceilings = ceilingsFrom(workflow);
  // check-desktop ran 25m15s against 25 minutes and check went green seven seconds later.
  const past = jobs(
    'cancelled',
    '2026-12-25T19:00:00Z',
    '2026-12-25T19:25:15Z',
    'check-shard (3/3)',
  );
  const timeouts = timeoutsFrom(past, ceilings);
  assert.equal(timeouts.length, 1);
  assert.equal(timeouts[0].ranSeconds, 1515);
});

test('only a cancelled job can be a timeout, and only one with a ceiling', () => {
  const ceilings = ceilingsFrom(workflow);
  const succeeded = jobs('success', '2026-12-25T19:00:00Z', '2026-12-25T19:25:15Z');
  assert.deepEqual(timeoutsFrom(succeeded, ceilings), []);
  const noCeiling = jobs('cancelled', '2026-12-25T19:00:00Z', '2026-12-25T20:00:00Z', 'unlimited');
  assert.deepEqual(timeoutsFrom(noCeiling, ceilings), []);
  const neverStarted = jobs('cancelled', null, null);
  assert.deepEqual(timeoutsFrom(neverStarted, ceilings), []);
});

test('the real workflow parses, so a parser that stopped matching fails here', () => {
  const real = readFileSync(new URL('../.github/workflows/check.yml', import.meta.url), 'utf8');
  const ceilings = ceilingsFrom(real);
  assert.ok(
    ceilings.size >= 5,
    `expected the real workflow to declare at least five ceilings, found ${ceilings.size}`,
  );
  // A job that exists today and sets a ceiling, so a walk that reads the file and finds nothing
  // cannot pass on the count alone.
  assert.ok(
    [...ceilings.keys()].some((name) => name.startsWith('check')),
    'no check job found',
  );
  for (const [name, minutes] of ceilings) assert.ok(minutes > 0, `${name} has no ceiling`);
});

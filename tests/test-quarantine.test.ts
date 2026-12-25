import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  classifyTap,
  decideFlake,
  quarantineDigest,
  tapProblems,
  validateQuarantine,
} from '../scripts/test-quarantine.ts';

// The registry starts empty and stays honest by construction: these tests pin the rules
// that stop it becoming a place failing tests go to be forgotten.

const entry = (overrides: Record<string, unknown> = {}) => ({
  test: 'tests/browser.test.ts::opens a page',
  owner: 'muse',
  issue: '#1400',
  added: '2026-12-26',
  expires: '2027-01-09',
  rate: '3/10 same-SHA runs @abc1234',
  class: 'timing',
  ...overrides,
});
const today = '2026-12-27';

test('the shipped registry is valid', () => {
  const entries = JSON.parse(readFileSync(new URL('./quarantine.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateQuarantine(entries, { today }), []);
});

test('a complete entry inside every cap is accepted', () => {
  assert.deepEqual(validateQuarantine([entry()], { today, totalTests: 1000 }), []);
});

test('expired, over-long, ownerless and duplicated entries are refused', () => {
  const errors = validateQuarantine(
    [
      entry({ expires: '2026-12-26' }),
      entry({ test: 'tests/a.test.ts::x', expires: '2027-02-01' }),
      entry({ test: 'tests/b.test.ts::y', owner: 'team' }),
      entry(),
    ],
    { today },
  );
  assert.ok(
    errors.some((error) => error.includes('expired')),
    errors.join('\n'),
  );
  assert.ok(
    errors.some((error) => error.includes('expiry window')),
    errors.join('\n'),
  );
  assert.ok(
    errors.some((error) => error.includes('owner')),
    errors.join('\n'),
  );
  assert.ok(
    errors.some((error) => error.includes('twice')),
    errors.join('\n'),
  );
});

test('critical suites and broken rates can never be quarantined', () => {
  for (const bad of [
    entry({ test: 'tests/lanes.test.ts::lease', critical: true }),
    entry({ test: 'tests/sandbox.test.ts::limits' }),
    entry({ rate: '6/10 same-SHA runs' }),
    entry({ rate: '0/10 same-SHA runs' }),
    entry({ rate: 'sometimes' }),
  ])
    assert.ok(validateQuarantine([bad], { today }).length > 0, JSON.stringify(bad));
});

test('the cap is a count and a share of the suite', () => {
  const many = Array.from({ length: 11 }, (_, index) =>
    entry({ test: `tests/file-${index}.test.ts::x` }),
  );
  assert.ok(validateQuarantine(many, { today }).some((error) => error.includes('cap')));
  assert.ok(
    validateQuarantine([entry(), entry({ test: 'tests/c.test.ts::z' })], {
      today,
      totalTests: 50,
    }).some((error) => error.includes('2%')),
  );
});

test('a measured rate decides broken, quarantine or monitor', () => {
  assert.equal(decideFlake(5, 10), 'broken');
  assert.equal(decideFlake(1, 10), 'quarantine');
  assert.equal(decideFlake(0, 10), 'monitor');
});

test('TAP failures are named and classified from their diagnostics', () => {
  const tap = [
    'TAP version 13',
    'ok 1 - passes',
    'not ok 2 - browser daemon starts',
    '  ---',
    '  error: spawn EAGAIN os error 11',
    '  ...',
    'not ok 3 - waits for the page',
    '  ---',
    '  error: test timed out after 120000ms',
    '  ...',
    'ok 4 - later # SKIP not today',
    '1..4',
  ].join('\n');
  const summary = classifyTap(tap);
  assert.deepEqual(
    {
      tests: summary.tests,
      passed: summary.passed,
      failed: summary.failed,
      skipped: summary.skipped,
    },
    { tests: 4, passed: 1, failed: 2, skipped: 1 },
  );
  assert.deepEqual(summary.failures, [
    { name: 'browser daemon starts', class: 'resource' },
    { name: 'waits for the page', class: 'timeout' },
  ]);
});

test('the digest lists soonest expiry first', () => {
  const digest = quarantineDigest(
    [entry(), entry({ test: 'tests/a.test.ts::x', expires: '2026-12-30' })],
    today,
  );
  assert.ok(digest.indexOf('tests/a.test.ts') < digest.indexOf('tests/browser.test.ts'));
  assert.equal(quarantineDigest([], today), 'Quarantine registry is empty.');
});

test('a shard that ran nothing is a failure, not a pass', () => {
  for (const tap of ['', 'TAP version 13\n1..0\n'])
    assert.deepEqual(tapProblems(classifyTap(tap)), [
      'no tests ran: the artifact holds no test results',
    ]);
});

test('a plan that promised more tests than were counted is a failure', () => {
  const truncated = ['TAP version 13', '1..40', 'ok 1 - passes', 'ok 2 - passes too'].join('\n');
  assert.deepEqual(tapProblems(classifyTap(truncated)), [
    'the plan announced 40 tests but 2 were counted',
  ]);
  const complete = ['TAP version 13', 'ok 1 - passes', '1..1'].join('\n');
  assert.deepEqual(tapProblems(classifyTap(complete)), []);
});

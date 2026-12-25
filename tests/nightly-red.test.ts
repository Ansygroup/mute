import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decide,
  failureBody,
  issueTitle,
  parseArgs,
  recoveryBody,
} from '../scripts/nightly-red.ts';

const action = {
  workflow: 'first-run',
  job: 'first-run-chat',
  status: 'failure',
  sha: 'abc1234def',
  runUrl: 'https://github.com/Ansygroup/mute/actions/runs/1',
  label: 'nightly-red',
  dryRun: false,
  now: '2026-12-24T02:17:00.000Z',
};

test('one issue per job, so the title names what is red', () => {
  assert.equal(
    issueTitle('first-run', 'first-run-chat'),
    'nightly-red: first-run / first-run-chat',
  );
  assert.notEqual(issueTitle('first-run', 'first-run'), issueTitle('first-run', 'first-run-chat'));
});

test('a red opens an issue and a red with an open issue comments on it', () => {
  assert.equal(decide('failure', null), 'create');
  assert.equal(decide('failure', 42), 'comment');
});

test('a green closes the issue it finds, and does nothing when there is none', () => {
  assert.equal(decide('success', 42), 'close');
  assert.equal(decide('success', null), 'nothing');
});

test('a cancelled or skipped run says nothing about main', () => {
  assert.equal(decide('cancelled', 42), 'nothing');
  assert.equal(decide('cancelled', null), 'nothing');
  assert.equal(decide('skipped', null), 'nothing');
});

test('the failure body carries the run, the job and the commit, and says who to tell', () => {
  const body = failureBody(action);
  assert.ok(body.includes(action.runUrl), 'no run url');
  assert.ok(body.includes(action.sha), 'no sha');
  assert.ok(body.includes('`first-run-chat`'), 'no job');
  assert.ok(body.includes('merge agent'), 'no reader');
  assert.ok(body.includes('closes itself'), 'no promise about closing');
});

test('the recovery body names the commit that went green and the run that proved it', () => {
  const body = recoveryBody({ ...action, status: 'success' });
  assert.ok(body.includes(action.sha));
  assert.ok(body.includes(action.runUrl));
});

test('arguments are required, and a dry run needs no token', () => {
  const parsed = parseArgs([
    '--workflow',
    'audio',
    '--job',
    'audio',
    '--status',
    'failure',
    '--sha',
    'abc1234',
    '--run-url',
    'https://example.test/run/1',
    '--dry-run',
  ]);
  assert.equal(parsed.workflow, 'audio');
  assert.equal(parsed.label, 'nightly-red');
  assert.equal(parsed.dryRun, true);
  assert.throws(() => parseArgs(['--workflow', 'audio']), /--job is required/);
});

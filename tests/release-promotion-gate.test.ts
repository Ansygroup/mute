import assert from 'node:assert/strict';
import test from 'node:test';
import { promotedBuildFor } from '../scripts/lib/release-promotion-gate.mjs';

// The gate is a pure function over the runs payload, so the three answers are asserted without
// stubbing the API: other commits' runs only, a failure for this commit, and a success.

const commit = 'a'.repeat(40);
const other = 'b'.repeat(40);
const run = (id: number, head_sha: string, conclusion: string, created_at: string) => ({
  id,
  head_sha,
  conclusion,
  created_at,
  html_url: `https://example.test/runs/${id}`,
});

test('a promotion refuses when the runs are all for other commits', () => {
  const answer = promotedBuildFor({
    commit,
    runs: { workflow_runs: [run(1, other, 'success', '2027-01-02T10:00:00Z')] },
  });
  assert.equal(answer.ok, false);
  assert.match(answer.ok === false ? answer.reason : '', /No packaged Windows build ran on/);
});

test('a promotion refuses when the only run for this commit failed, however complete the assets look', () => {
  const answer = promotedBuildFor({
    commit,
    runs: {
      workflow_runs: [
        run(2, commit, 'failure', '2027-01-02T10:00:00Z'),
        run(3, other, 'success', '2027-01-02T09:00:00Z'),
      ],
    },
  });
  assert.equal(answer.ok, false);
  assert.match(answer.ok === false ? answer.reason : '', /No packaged Windows build ran green on/);
  assert.match(answer.ok === false ? answer.seen.join(' ') : '', /2:failure/);
});

test('a promotion proceeds on a green run for this commit and names it', () => {
  const answer = promotedBuildFor({
    commit,
    runs: {
      workflow_runs: [
        run(4, commit, 'success', '2027-01-02T08:00:00Z'),
        run(5, commit, 'success', '2027-01-02T11:00:00Z'),
        run(6, other, 'success', '2027-01-02T12:00:00Z'),
      ],
    },
  });
  assert.equal(answer.ok, true);
  // The newest green on this commit, not the oldest and not another commit's run.
  assert.equal(answer.ok === true ? answer.run.id : null, 5);
  assert.match(
    `promoting mute-v1 on packaged build run ${answer.ok === true ? answer.run.id : ''} for ${commit}`,
    /packaged build run 5/,
  );
});

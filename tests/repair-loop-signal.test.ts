import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findSignal, windowStart, type FetchLike } from '../scripts/repair-loop-signal.ts';

const now = new Date('2026-12-08T12:00:00Z');
const since = now.getTime() - 24 * 3_600_000;

// A stub that answers the two endpoints the signal reads, so the rule can be tested
// Without the network and without a red run on main to wait for.
function stub(
  commits: { sha: string; at: string; runs: { name: string; conclusion: string }[] }[],
) {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    if (url.includes('/commits?sha=main')) {
      return {
        ok: true,
        status: 200,
        json: async () =>
          commits.map((commit) => ({
            sha: commit.sha,
            commit: { committer: { date: commit.at } },
          })),
      };
    }
    const sha = url.split('/commits/')[1]?.split('/')[0];
    const commit = commits.find((entry) => entry.sha === sha);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        check_runs: (commit?.runs ?? []).map((run) => ({
          name: run.name,
          conclusion: run.conclusion,
          details_url: null,
        })),
      }),
    };
  };
  return { fetchImpl, calls };
}

test('a docs commit with no check runs is passed over, not treated as green or as the end', async () => {
  const { fetchImpl } = stub([
    { sha: 'docs-commit', at: '2026-12-08T11:00:00Z', runs: [] },
    {
      sha: 'red-commit',
      at: '2026-12-08T10:00:00Z',
      runs: [{ name: 'check', conclusion: 'failure' }],
    },
  ]);
  const found = await findSignal({ fetchImpl, token: 't', repo: 'o/r', since });
  assert.equal(found.signal?.sha, 'red-commit');
  assert.deepEqual(found.scanned, ['docs-commit', 'red-commit']);
});

test('a run cancelled by a newer commit is not a defect', async () => {
  const { fetchImpl } = stub([
    {
      sha: 'superseded',
      at: '2026-12-08T11:00:00Z',
      runs: [{ name: 'check', conclusion: 'cancelled' }],
    },
    {
      sha: 'red-commit',
      at: '2026-12-08T10:00:00Z',
      runs: [{ name: 'measure', conclusion: 'failure' }],
    },
  ]);
  const found = await findSignal({ fetchImpl, token: 't', repo: 'o/r', since });
  assert.equal(found.signal?.sha, 'red-commit');
  assert.deepEqual(found.skipped, [{ sha: 'superseded', cancelled: ['check'] }]);
});

test('nothing is a signal when every completed run succeeded', async () => {
  const { fetchImpl } = stub([
    { sha: 'green', at: '2026-12-08T11:00:00Z', runs: [{ name: 'check', conclusion: 'success' }] },
  ]);
  const found = await findSignal({ fetchImpl, token: 't', repo: 'o/r', since });
  assert.equal(found.signal, null);
  assert.equal(found.head, 'green');
});

test('the scan stops at the last commit a round checked', async () => {
  const { fetchImpl } = stub([
    { sha: 'newer', at: '2026-12-08T11:00:00Z', runs: [{ name: 'check', conclusion: 'success' }] },
    {
      sha: 'checked',
      at: '2026-12-08T10:00:00Z',
      runs: [{ name: 'check', conclusion: 'failure' }],
    },
  ]);
  const found = await findSignal({
    fetchImpl,
    token: 't',
    repo: 'o/r',
    since,
    lastCheckedSha: 'checked',
  });
  assert.equal(found.signal, null);
  assert.deepEqual(found.scanned, ['newer']);
});

test('a lost state file falls back to 24 hours, and a stale one never reaches further', () => {
  assert.equal(windowStart({ now }), since);
  const old = windowStart({ lastCheckedAt: '2026-11-01T00:00:00Z', now });
  assert.equal(old, since);
  const recent = windowStart({ lastCheckedAt: '2026-12-08T11:00:00Z', now });
  assert.equal(recent, Date.parse('2026-12-08T11:00:00Z'));
});

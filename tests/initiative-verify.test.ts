import assert from 'node:assert/strict';
import test from 'node:test';
import { countsAsSuccess, verifyAction, verifyFinding } from '../src/server/initiative-verify.ts';
import type { WatcherFinding } from '../src/server/initiative-watchers.ts';

// C2: the check runner. A check that now returns nothing is confirmed; one that still returns the
// Finding is contradicted, reopens the matter and counts toward the failure streak; a check that
// Throws is unknown and is never read as success anywhere.

const context = {
  now: Date.parse('2026-12-17T04:00:00.000Z'),
  tickMs: 300_000,
  since: new Date(0),
};
const finding: WatcherFinding = { watcher: 'due-task', key: 'task:1', evidence: { taskId: '1' } };

test('a check that no longer finds the thing confirms the action', async () => {
  const result = await verifyFinding(finding, async () => [], context);
  assert.equal(result.verdict, 'confirmed');
});

test('a check that still finds the thing contradicts it', async () => {
  const result = await verifyFinding(finding, async () => [finding], context);
  assert.equal(result.verdict, 'contradicted');
  assert.deepEqual(result.evidence, { stillPresent: { taskId: '1' } });
});

test('a check that throws is unknown, and unknown is never success', async () => {
  const result = await verifyFinding(
    finding,
    async () => {
      throw new Error('relation does not exist');
    },
    context,
  );
  assert.equal(result.verdict, 'unknown');
  assert.match(String(result.evidence.error), /relation does not exist/);
  assert.equal(countsAsSuccess('unknown'), false);
  assert.equal(countsAsSuccess('contradicted'), false);
  assert.equal(countsAsSuccess('confirmed'), true);
});

test('a contradicted action reopens its matter and counts one failure', async () => {
  const verdicts: Array<{ id: string; verdict: string }> = [];
  const failures: Array<{ kind: string; detail?: string }> = [];
  const reopened: string[] = [];
  const result = await verifyAction(
    { id: 'action-1', watcher: 'due-task', key: 'task:1' },
    async () => [finding],
    {
      ...context,
      recordVerdict: async (id, verdict) => {
        verdicts.push({ id, verdict });
      },
      reopen: async (item) => {
        reopened.push(item.key);
        return true;
      },
      recordFailure: async (event) => {
        failures.push({ kind: event.kind, detail: event.detail });
      },
    },
  );
  assert.equal(result.verdict, 'contradicted');
  assert.equal(result.reopened, true);
  assert.deepEqual(verdicts, [{ id: 'action-1', verdict: 'contradicted' }]);
  assert.deepEqual(reopened, ['task:1']);
  assert.equal(failures.length, 1);
  assert.equal(failures[0]!.kind, 'failed');
});

test('an unknown check writes the verdict and nothing else', async () => {
  const verdicts: string[] = [];
  let reopened = false;
  let failures = 0;
  const result = await verifyAction(
    { id: 'action-2', watcher: 'due-task', key: 'task:1' },
    async () => {
      throw new Error('timed out');
    },
    {
      ...context,
      recordVerdict: async (_id, verdict) => {
        verdicts.push(verdict);
      },
      reopen: async () => {
        reopened = true;
        return true;
      },
      recordFailure: async () => {
        failures += 1;
      },
    },
  );
  assert.equal(result.verdict, 'unknown');
  assert.equal(result.reopened, false);
  assert.deepEqual(verdicts, ['unknown']);
  assert.equal(reopened, false, 'an unknown check reopened a matter');
  assert.equal(failures, 0, 'an unknown check counted as a failure');
});

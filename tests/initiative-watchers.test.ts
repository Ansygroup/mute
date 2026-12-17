import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findUnfinishedTurns,
  unfinishedTurnSql,
  unfinishedTurnWatcher,
} from '../src/server/initiative-watchers.ts';

// B2, A1: a turn that ended unfinished and nobody came back to. The suite has no database, so the
// Rows are supplied here and the SQL is pinned by its own test: the two failure prefixes and the
// Anti-join that drops a thread somebody already moved on from cannot be deleted without this
// Failing.

type Call = { text: string; values: unknown[] };

const pool = (rows: Array<Record<string, unknown>>) => {
  const calls: Call[] = [];
  return {
    calls,
    query: async (text: string, values: unknown[]) => {
      calls.push({ text, values });
      return { rows };
    },
  };
};

test('a failed promise turn becomes one finding, keyed by its thread', async () => {
  const fake = pool([
    {
      turn_id: 'turn-1',
      thread_id: 'thread-1',
      error: 'The turn ended with a promise instead of a result: try again later',
      finished_at: new Date('2026-12-17T00:00:00.000Z'),
    },
  ]);
  const findings = await findUnfinishedTurns(fake, 'owner-1');
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.watcher, unfinishedTurnWatcher);
  assert.equal(findings[0]!.key, 'thread:thread-1');
  assert.deepEqual(findings[0]!.evidence, {
    turnId: 'turn-1',
    threadId: 'thread-1',
    error: 'The turn ended with a promise instead of a result: try again later',
    finishedAt: '2026-12-17T00:00:00.000Z',
  });
  assert.deepEqual(fake.calls[0]!.values, ['owner-1', 20], 'the query was not scoped to the owner');
});

test('a thread the query finds nothing for produces no finding', async () => {
  assert.deepEqual(await findUnfinishedTurns(pool([]), 'owner-1'), []);
});

test('the query keeps the two failure prefixes and the anti-join that drops a later turn', () => {
  assert.match(unfinishedTurnSql, /The turn ended with a promise instead of a result:%/);
  assert.match(unfinishedTurnSql, /The turn ended unfinished:%/);
  assert.match(unfinishedTurnSql, /NOT EXISTS/);
  assert.match(unfinishedTurnSql, /\(l\.created_at, l\.id\) > \(u\.created_at, u\.id\)/);
  assert.match(unfinishedTurnSql, /u\.status = 'failed'/);
  assert.match(unfinishedTurnSql, /LIMIT \$2/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dueTaskSql,
  dueTaskWatcher,
  failedScheduleRunSql,
  failedScheduleRunWatcher,
  findFailedScheduleRuns,
  findDueTasks,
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

test('a task past its check becomes one finding, keyed by the task', async () => {
  const fake = pool([
    {
      id: 'task-1',
      title: 'waiting on the bank reply',
      next_check: new Date('2026-12-17T01:00:00.000Z'),
      session_id: 'session-1',
    },
  ]);
  const findings = await findDueTasks(fake, 'owner-1');
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.watcher, dueTaskWatcher);
  assert.equal(findings[0]!.key, 'task:task-1');
  assert.deepEqual(findings[0]!.evidence, {
    taskId: 'task-1',
    title: 'waiting on the bank reply',
    nextCheck: '2026-12-17T01:00:00.000Z',
    sessionId: 'session-1',
  });
  assert.deepEqual(fake.calls[0]!.values, ['owner-1', 20]);
});

test('the due-task query keeps its clock condition, its open state and its owner scope', () => {
  assert.match(dueTaskSql, /state = 'open'/);
  assert.match(dueTaskSql, /next_check IS NOT NULL/);
  assert.match(dueTaskSql, /next_check < now\(\)/);
  assert.match(dueTaskSql, /owner_id = \$1/);
  assert.match(dueTaskSql, /LIMIT \$2/);
});

test('a schedule run whose turn failed becomes one finding, keyed by the run', async () => {
  const fake = pool([
    {
      run_id: 'run-1',
      schedule_id: 'schedule-1',
      title: 'morning check',
      turn_id: 'turn-9',
      scheduled_for: new Date('2026-12-17T05:00:00.000Z'),
      created_at: new Date('2026-12-17T05:00:04.000Z'),
      error: 'The model request failed.',
      source_id: 'schedule:schedule-1:job-1',
    },
  ]);
  const since = new Date('2026-12-17T00:00:00.000Z');
  const findings = await findFailedScheduleRuns(fake, 'owner-1', since);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.watcher, failedScheduleRunWatcher);
  assert.equal(findings[0]!.key, 'schedule-run:run-1');
  assert.deepEqual(findings[0]!.evidence, {
    runId: 'run-1',
    scheduleId: 'schedule-1',
    title: 'morning check',
    turnId: 'turn-9',
    scheduledFor: '2026-12-17T05:00:00.000Z',
    error: 'The model request failed.',
    turnSourceId: 'schedule:schedule-1:job-1',
  });
  assert.deepEqual(fake.calls[0]!.values, ['owner-1', since, 20]);
});

test('the failed-run query joins the run to its own turn, and keeps the watermark', () => {
  assert.match(
    failedScheduleRunSql,
    /JOIN turns u ON u\.id = r\.turn_id AND u\.owner_id = r\.owner_id/,
  );
  assert.match(failedScheduleRunSql, /u\.status = 'failed'/);
  assert.match(failedScheduleRunSql, /r\.created_at >= \$2/);
  assert.match(failedScheduleRunSql, /r\.owner_id = \$1/);
  assert.match(failedScheduleRunSql, /LIMIT \$3/);
});

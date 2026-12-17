import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeAnsweredOwnerMessages,
  closeAnsweredOwnerMessagesSql,
  dueTaskSql,
  dueTaskWatcher,
  failedScheduleRunSql,
  failedScheduleRunWatcher,
  findFailedScheduleRuns,
  findDueTasks,
  findStalledLoop,
  findUnfinishedTurns,
  findUnansweredOwnerMessages,
  findUntouchedProjectItems,
  unansweredOwnerMessageSql,
  unansweredOwnerMessageWatcher,
  stalledLoopSql,
  stalledLoopWatcher,
  untouchedProjectItemSql,
  untouchedProjectItemWatcher,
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

test('a loop whose last pass is too old becomes one finding, with the same rule the guard uses', async () => {
  const tickMs = 5 * 60_000;
  const last = new Date('2026-12-17T02:00:00.000Z');
  const stale = await findStalledLoop(
    pool([{ last_tick: last }]),
    'owner-1',
    last.getTime() + 12 * 60_000,
    tickMs,
  );
  assert.equal(stale.length, 1);
  assert.equal(stale[0]!.watcher, stalledLoopWatcher);
  assert.equal(stale[0]!.key, 'loop');
  assert.deepEqual(stale[0]!.evidence, {
    lastTick: '2026-12-17T02:00:00.000Z',
    minutes: 12,
    tickMs,
  });
  const fresh = await findStalledLoop(
    pool([{ last_tick: last }]),
    'owner-1',
    last.getTime() + 60_000,
    tickMs,
  );
  assert.deepEqual(fresh, [], 'a pass one minute ago is not stalled');
});

test('a loop that never ticked is not stalled', async () => {
  assert.deepEqual(
    await findStalledLoop(pool([{ last_tick: null }]), 'owner-1', Date.now(), 300_000),
    [],
  );
  assert.deepEqual(await findStalledLoop(pool([]), 'owner-1', Date.now(), 300_000), []);
  assert.match(stalledLoopSql, /kind = 'tick'/);
});

test('an untouched project item becomes one finding, keyed by project and entry', async () => {
  const fake = pool([
    {
      id: 'entry-1',
      project: 'veyera',
      title: 'add the size chart',
      status: 'open',
      updated_at: new Date('2026-12-10T09:00:00.000Z'),
    },
  ]);
  const findings = await findUntouchedProjectItems(fake, 'owner-1', 3 * 24 * 60 * 60_000);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.watcher, untouchedProjectItemWatcher);
  assert.equal(findings[0]!.key, 'project:veyera:entry-1');
  assert.deepEqual(findings[0]!.evidence, {
    entryId: 'entry-1',
    project: 'veyera',
    title: 'add the size chart',
    status: 'open',
    updatedAt: '2026-12-10T09:00:00.000Z',
  });
  assert.deepEqual(fake.calls[0]!.values, ['owner-1', 3 * 24 * 60 * 60_000, 20]);
});

test('the project-item query leaves alone anything blocked on the owner or already woken', () => {
  assert.match(untouchedProjectItemSql, /kind IN \('task', 'idea'\)/);
  assert.match(untouchedProjectItemSql, /status IN \('open', 'in_progress'\)/);
  assert.match(untouchedProjectItemSql, /blocked_by IS NULL/);
  assert.match(untouchedProjectItemSql, /\(wake_at IS NULL OR wake_at < now\(\)\)/);
  assert.match(
    untouchedProjectItemSql,
    /updated_at < now\(\) - \(\$2::int \* interval '1 millisecond'\)/,
  );
});

test('an owner message nothing answered becomes one finding, keyed by its thread', async () => {
  const fake = pool([
    {
      thread_id: 'thread-4',
      message_id: 'message-7',
      created_at: new Date('2026-12-16T20:00:00.000Z'),
    },
  ]);
  const findings = await findUnansweredOwnerMessages(fake, 'owner-1', 10 * 60_000);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.watcher, unansweredOwnerMessageWatcher);
  assert.equal(findings[0]!.key, 'thread:thread-4');
  assert.deepEqual(findings[0]!.evidence, {
    messageId: 'message-7',
    threadId: 'thread-4',
    sentAt: '2026-12-16T20:00:00.000Z',
  });
  assert.deepEqual(fake.calls[0]!.values, ['owner-1', 10 * 60_000, 20]);
});

test('the unanswered query needs the owner message to be the newest thing in the thread', () => {
  assert.match(unansweredOwnerMessageSql, /m\.role = 'user'/);
  assert.match(unansweredOwnerMessageSql, /m\.hidden_at IS NULL/);
  assert.match(unansweredOwnerMessageSql, /a\.role = 'assistant'/);
  assert.match(unansweredOwnerMessageSql, /n\.hidden_at IS NULL/);
  assert.match(unansweredOwnerMessageSql, /LIMIT \$3/);
});

test('the watcher closes its own candidate when the thread is answered', async () => {
  const fake = pool([{ key: 'thread:thread-4' }]);
  const closed = await closeAnsweredOwnerMessages(fake, 'owner-1', 10 * 60_000);
  assert.deepEqual(closed, ['thread:thread-4']);
  assert.deepEqual(fake.calls[0]!.values, ['owner-1', unansweredOwnerMessageWatcher, 10 * 60_000]);
  assert.match(closeAnsweredOwnerMessagesSql, /SET state = 'closed'/);
  assert.match(closeAnsweredOwnerMessagesSql, /c\.state = 'open'/);
  assert.match(closeAnsweredOwnerMessagesSql, /RETURNING c\.key/);
});

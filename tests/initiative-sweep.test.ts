import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import {
  createInitiativeSweep,
  defaultWatchers,
  type SweepResult,
  type SweepWatcher,
} from '../src/server/initiative-sweep.ts';
import { findStalledLoop, type WatcherFinding } from '../src/server/initiative-watchers.ts';

// B6: one sweep over every watcher. The suite has no database, so the store, the recorder and the
// Watchers are supplied here; what is proved is the accounting and the one rule that matters - a
// Sweep with nothing to find writes no candidate and still ticks, and a watcher that throws is named
// Rather than taking the sweep down with it.

const finding = (key: string): WatcherFinding => ({
  watcher: 'due-task',
  key,
  evidence: { taskId: key },
});

function harness(
  watchers: SweepWatcher[],
  closed: string[] = [],
  at = Date.parse('2026-12-17T04:00:00.000Z'),
) {
  const sweeps: Array<{ ts: number; result: SweepResult }> = [];
  const recorded: string[] = [];
  let closeCalls = 0;
  const sweep = createInitiativeSweep({
    pool: {} as Pool,
    ownerId: 'owner-1',
    watchers,
    record: async (item) => {
      recorded.push(item.key);
    },
    close: async () => {
      closeCalls += 1;
      return closed;
    },
    store: {
      last: async () => {
        const last = sweeps.at(-1);
        return last ? new Date(last.ts) : null;
      },
      add: async (result) => {
        sweeps.push({ ts: at, result });
      },
    },
    now: () => at,
    tickMs: 5 * 60_000,
  });
  return { sweep, sweeps, recorded, closeCalls: () => closeCalls };
}

test('a sweep with nothing to find writes no candidate and one heartbeat', async () => {
  const { sweep, sweeps, recorded } = harness([{ name: 'quiet', find: async () => [] }]);
  const result = await sweep();
  assert.deepEqual(result, { found: 0, recorded: 0, verified: 0, closed: 0, failed: [] });
  assert.deepEqual(recorded, []);
  assert.equal(sweeps.length, 1, 'a sweep must leave exactly one heartbeat');
  assert.deepEqual(sweeps[0]!.result, {
    found: 0,
    recorded: 0,
    verified: 0,
    closed: 0,
    failed: [],
  });
});

test('a sweep with three findings writes three', async () => {
  const { sweep, sweeps, recorded } = harness([
    { name: 'three', find: async () => [finding('a'), finding('b'), finding('c')] },
  ]);
  const result = await sweep();
  assert.equal(result.found, 3);
  assert.equal(result.recorded, 3);
  assert.deepEqual(recorded, ['a', 'b', 'c']);
  assert.equal(sweeps.length, 1);
  assert.equal(sweeps[0]!.result.recorded, 3);
});

test('a watcher that throws is named, and the others still run', async () => {
  const { sweep, recorded } = harness([
    {
      name: 'broken',
      find: async () => {
        throw new Error('relation does not exist');
      },
    },
    { name: 'working', find: async () => [finding('a')] },
  ]);
  const result = await sweep();
  assert.deepEqual(result.failed, ['broken']);
  assert.deepEqual(recorded, ['a'], 'the working watcher did not run after the broken one threw');
});

test('the close path runs once and its count is reported', async () => {
  const { sweep, closeCalls } = harness([{ name: 'quiet', find: async () => [] }], ['thread:1']);
  const result = await sweep();
  assert.equal(closeCalls(), 1);
  assert.equal(result.closed, 1);
});

test('every watcher the design names is wired into the default sweep', () => {
  assert.deepEqual(defaultWatchers.map((watcher) => watcher.name).sort(), [
    'due-task',
    'failed-schedule-run',
    'stalled-loop',
    'unanswered-owner-message',
    'unfinished-turn',
    'untouched-project-item',
  ]);
});

// The defect the owner caught at 04:20: the sweep wrote its heartbeat into `loop_events`, the same
// Table the stalled-loop watcher reads, so every sweep reset the window it was measuring. On a
// Five-minute timer the loop would look alive forever and the watcher could never fire. The test is
// The one that matters: a loop whose last real tick is twenty minutes old is still found on the
// Second sweep in a row.
test('a loop that has been quiet for twenty minutes is still found on the second sweep', async () => {
  const at = Date.parse('2026-12-17T04:00:00.000Z');
  const lastRealTick = new Date(at - 20 * 60_000);
  const pool = {
    query: async (text: string) =>
      text.includes('loop_events') ? { rows: [{ last_tick: lastRealTick }] } : { rows: [] },
  } as unknown as import('pg').Pool;
  const sweeps: Array<{ ts: number; result: SweepResult }> = [];
  const recorded: string[] = [];
  const sweep = createInitiativeSweep({
    pool,
    ownerId: 'owner-1',
    watchers: [
      {
        name: 'stalled-loop',
        find: (context) => findStalledLoop(pool, context.ownerId, context.now, context.tickMs),
      },
    ],
    record: async (item) => {
      recorded.push(item.key);
    },
    close: async () => [],
    store: {
      last: async () => {
        const last = sweeps.at(-1);
        return last ? new Date(last.ts) : null;
      },
      add: async (result) => {
        sweeps.push({ ts: at, result });
      },
    },
    now: () => at,
    tickMs: 5 * 60_000,
  });
  const first = await sweep();
  const second = await sweep();
  assert.equal(first.found, 1, 'the first sweep did not see the quiet loop');
  assert.equal(second.found, 1, 'the second sweep lost the loop because of its own heartbeat');
  assert.deepEqual(recorded, ['loop', 'loop']);
  assert.equal(sweeps.length, 2);
});

test('a finding opens an action, and a later sweep checks it with the watcher that raised it', async () => {
  const at = Date.parse('2026-12-17T04:00:00.000Z');
  const tickMs = 5 * 60_000;
  const started: Array<{
    id: string;
    watcher: string;
    key: string;
    startedAt: string;
    verdict: string | null;
  }> = [];
  const verdicts: Array<{ id: string; verdict: string }> = [];
  const reopened: Array<{ watcher: string; key: string }> = [];
  const failures: Array<{ kind: string; detail?: string }> = [];
  let stillBroken = true;
  let clock = at;
  const sweeps: SweepResult[] = [];
  const sweep = createInitiativeSweep({
    pool: {} as Pool,
    ownerId: 'owner-1',
    watchers: [
      {
        name: 'due-task',
        find: async () => (stillBroken ? [finding('task-1')] : []),
      },
    ],
    record: async () => {},
    actions: {
      start: async (item) => {
        const action = {
          id: `action-${started.length + 1}`,
          watcher: item.watcher,
          key: item.key,
          startedAt: new Date(clock).toISOString(),
          verdict: null,
        };
        started.push(action);
        return action;
      },
      open: async () => started.map((action) => ({ ...action })),
      recordVerdict: async (id, verdict) => {
        verdicts.push({ id, verdict });
        const action = started.find((entry) => entry.id === id);
        if (action) action.verdict = verdict;
      },
      reopen: async (item) => {
        reopened.push({ watcher: item.watcher, key: item.key });
        return true;
      },
      recordFailure: async (event) => {
        failures.push({ kind: event.kind, detail: event.detail });
      },
    },
    close: async () => [],
    store: {
      last: async () => null,
      add: async (result) => {
        sweeps.push(result);
      },
    },
    now: () => clock,
    tickMs,
  });

  assert.deepEqual(await sweep(), { found: 1, recorded: 1, verified: 0, closed: 0, failed: [] });
  assert.equal(started.length, 1);
  assert.deepEqual(verdicts, []);

  stillBroken = false;
  clock = at + tickMs;
  assert.deepEqual(await sweep(), { found: 0, recorded: 0, verified: 1, closed: 0, failed: [] });
  assert.deepEqual(verdicts, [{ id: 'action-1', verdict: 'confirmed' }]);
  // A confirmation closes the matter and counts nothing as a failure.
  assert.equal(reopened.length, 0);
  assert.equal(failures.length, 0);

  stillBroken = true;
  clock = at + 2 * tickMs;
  await sweep();
  assert.equal(started.length, 2);
  clock = at + 3 * tickMs;
  await sweep();
  assert.deepEqual(verdicts.at(-1), { id: 'action-2', verdict: 'contradicted' });
  // A contradiction reopens the matter and writes the failure the loop guard counts.
  assert.deepEqual(reopened, [{ watcher: 'due-task', key: 'task-1' }]);
  assert.deepEqual(
    failures.map((event) => event.kind),
    ['failed'],
  );
  assert.match(failures[0].detail ?? '', /check contradicted: due-task task-1/);
  assert.equal(sweeps.length, 4);
});

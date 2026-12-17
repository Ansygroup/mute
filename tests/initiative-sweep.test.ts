import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import {
  createInitiativeSweep,
  defaultWatchers,
  type SweepWatcher,
} from '../src/server/initiative-sweep.ts';
import type { LoopEvent } from '../src/server/loop-guard.ts';
import type { WatcherFinding } from '../src/server/initiative-watchers.ts';

// B6: one sweep over every watcher. The suite has no database, so the store, the recorder and the
// Watchers are supplied here; what is proved is the accounting and the one rule that matters - a
// Sweep with nothing to find writes no candidate and still ticks, and a watcher that throws is named
// Rather than taking the sweep down with it.

const finding = (key: string): WatcherFinding => ({
  watcher: 'due-task',
  key,
  evidence: { taskId: key },
});

function harness(watchers: SweepWatcher[], closed: string[] = []) {
  const events: LoopEvent[] = [];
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
      add: async (event) => {
        events.push(event);
      },
      since: async () => [],
    },
    now: () => Date.parse('2026-12-17T04:00:00.000Z'),
    tickMs: 5 * 60_000,
  });
  return { sweep, events, recorded, closeCalls: () => closeCalls };
}

test('a sweep with nothing to find writes no candidate and one tick', async () => {
  const { sweep, events, recorded } = harness([{ name: 'quiet', find: async () => [] }]);
  const result = await sweep();
  assert.deepEqual(result, { found: 0, recorded: 0, closed: 0, failed: [] });
  assert.deepEqual(recorded, []);
  assert.equal(events.length, 1, 'a sweep must leave exactly one tick');
  assert.equal(events[0]!.kind, 'tick');
});

test('a sweep with three findings writes three', async () => {
  const { sweep, events, recorded } = harness([
    { name: 'three', find: async () => [finding('a'), finding('b'), finding('c')] },
  ]);
  const result = await sweep();
  assert.equal(result.found, 3);
  assert.equal(result.recorded, 3);
  assert.deepEqual(recorded, ['a', 'b', 'c']);
  assert.equal(events.length, 1);
  assert.match(String(events[0]!.detail), /3 found, 3 recorded/);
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

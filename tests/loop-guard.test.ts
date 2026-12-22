import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import {
  admission,
  createLoopGuard,
  digestText,
  failureStreak,
  loopLimits,
  stalledFor,
  type LoopEvent,
  type LoopLimits,
  type LoopStore,
} from '../src/server/loop-guard.ts';
import type { ProjectMemoryEntry } from '../src/server/project-memory.ts';
import {
  createProjectResume,
  type ResumeMemory,
  type StartOutcome,
} from '../src/server/project-resume.ts';

const hour = 3_600_000;
const limits: LoopLimits = { maxTurnsPerDay: 3, maxFailures: 3, haltMs: 6 * hour, digestHour: 20 };
const t0 = Date.parse('2026-06-01T12:00:00.000Z');

function memoryStore(): LoopStore & { events: LoopEvent[] } {
  const events: LoopEvent[] = [];
  return {
    events,
    async add(event) {
      events.push(event);
    },
    async since(ts) {
      return events.filter((event) => event.ts >= ts);
    },
    async prune(before) {
      for (let i = events.length - 1; i >= 0; i--) if (events[i]!.ts < before) events.splice(i, 1);
    },
  };
}

function fakeMemory(): ResumeMemory & { rows: ProjectMemoryEntry[] } {
  const rows: ProjectMemoryEntry[] = [];
  let clock = t0;
  const stamp = () => new Date((clock += 1000)).toISOString();
  return {
    rows,
    async write(project, raw) {
      const input = raw as Partial<ProjectMemoryEntry> & {
        kind: ProjectMemoryEntry['kind'];
        title: string;
      };
      const at = stamp();
      const entry: ProjectMemoryEntry = {
        id: randomUUID(),
        project,
        kind: input.kind,
        title: input.title,
        body: input.body ?? '',
        status: input.status ?? (input.kind === 'task' || input.kind === 'idea' ? 'open' : null),
        blockedBy: input.blockedBy ?? null,
        priority: input.priority ?? 0,
        source: input.source ?? null,
        refId: input.refId ?? null,
        wakeAt: input.wakeAt ?? null,
        createdAt: at,
        updatedAt: at,
      };
      rows.push(entry);
      return { ...entry };
    },
    async update(project, id, raw) {
      const entry = rows.find((row) => row.project === project && row.id === id);
      if (!entry) return undefined;
      Object.assign(entry, raw as Partial<ProjectMemoryEntry>, { updatedAt: stamp() });
      if (entry.status !== 'blocked') entry.blockedBy = null;
      return { ...entry };
    },
    async read(project, id) {
      const entry = rows.find((row) => row.project === project && row.id === id);
      return entry ? { ...entry } : undefined;
    },
    async list(project, raw = {}) {
      const filter = raw as { kind?: string };
      return rows
        .filter((row) => row.project === project && (!filter.kind || row.kind === filter.kind))
        .map((row) => ({ ...row }));
    },
    async projects() {
      return [...new Set(rows.map((row) => row.project))];
    },
  };
}

const failed: StartOutcome = { kind: 'blocked', reason: 'failed', note: 'synthetic failure' };
const ev = (kind: LoopEvent['kind'], ts: number): LoopEvent => ({ kind, ts });

describe('loop guard', () => {
  test('limits read whole numbers and fall back otherwise', () => {
    assert.deepEqual(loopLimits({}), {
      maxTurnsPerDay: 24,
      maxFailures: 3,
      haltMs: 6 * hour,
      digestHour: 20,
    });
    const bad = loopLimits({
      MUTE_LOOP_MAX_TURNS_PER_DAY: '0',
      MUTE_LOOP_MAX_FAILURES: '2.5',
      MUTE_LOOP_HALT_HOURS: 'x',
      MUTE_LOOP_DIGEST_HOUR: '24',
    });
    assert.equal(bad.maxTurnsPerDay, 24);
    assert.equal(bad.maxFailures, 3);
    assert.equal(bad.haltMs, 6 * hour);
    assert.equal(bad.digestHour, 20);
    assert.equal(loopLimits({ MUTE_LOOP_MAX_FAILURES: '5' }).maxFailures, 5);
    assert.equal(loopLimits({ MUTE_LOOP_HALT_HOURS: '1' }).haltMs, hour);
  });

  test('three failures in a row stop starts until the halt time passes', () => {
    const events = [
      ev('failed', t0 - 3000),
      ev('blocked', t0 - 2000),
      ev('failed', t0 - 1000),
      ev('failed', t0),
    ];
    assert.equal(failureStreak(events).streak, 3);
    const stopped = admission(events, t0 + hour, limits);
    assert.equal(stopped.ok, false);
    assert.equal(admission(events, t0 + 6 * hour + 1, limits).ok, true);
    assert.equal(admission(events.slice(0, 2), t0, limits).ok, true);
  });

  test('a finished item resets the failure streak', () => {
    const events = [
      ev('failed', t0 - 4000),
      ev('failed', t0 - 3000),
      ev('finished', t0 - 2000),
      ev('failed', t0 - 1000),
    ];
    assert.equal(failureStreak(events).streak, 1);
    assert.equal(admission(events, t0, limits).ok, true);
  });

  test('the daily start limit counts only the last 24 hours', () => {
    const starts = [
      ev('started', t0 - 30 * hour),
      ev('started', t0 - 3 * hour),
      ev('started', t0 - 2 * hour),
    ];
    assert.equal(admission(starts, t0, limits).ok, true);
    const full = [...starts, ev('started', t0 - hour)];
    const verdict = admission(full, t0, limits);
    assert.equal(verdict.ok, false);
    assert.equal(admission(full, t0 + 22 * hour + 1, limits).ok, true);
  });

  test('stall detection allows two intervals and a minute', () => {
    assert.equal(stalledFor(t0, t0 + 10 * 60_000 + 60_000, 300_000), false);
    assert.equal(stalledFor(t0, t0 + 10 * 60_000 + 60_001, 300_000), true);
  });

  test('the digest counts the last day and leaves out ticks', () => {
    const text = digestText(
      [
        ev('tick', t0),
        ev('started', t0),
        ev('finished', t0),
        ev('failed', t0),
        ev('blocked', t0),
        ev('started', t0 - 30 * hour),
      ],
      t0 + 1,
    );
    assert.match(text, /1 started, 1 finished, 1 failed, 1 waiting on you/);
  });

  test('the resume loop stops after three failed items, tells the owner once and keeps in-progress items checked', async () => {
    const store = memoryStore();
    const memory = fakeMemory();
    for (const title of ['a', 'b', 'c', 'd'])
      await memory.write('shop', { kind: 'task', title, priority: 10 - title.charCodeAt(0) + 97 });
    const said: string[] = [];
    const guard = createLoopGuard({
      store,
      limits,
      tickMs: 300_000,
      now: () => t0,
      notify: async (text) => void said.push(text),
    });
    const calls: string[] = [];
    const resume = createProjectResume({
      memory,
      guard,
      start: async (_project, entry) => {
        calls.push(entry.title);
        return failed;
      },
    });
    const first = await resume.settle();
    assert.equal(first.kind, 'paused');
    assert.deepEqual(calls, ['a', 'b', 'c']);
    assert.equal(said.length, 1);
    assert.match(said[0]!, /stopped after 3 failed items/);
    const again = await resume.settle();
    assert.equal(again.kind, 'paused');
    assert.deepEqual(calls, ['a', 'b', 'c']);
    assert.equal(said.length, 1);
    assert.equal(store.events.filter((e) => e.kind === 'halted').length, 1);
    assert.equal(store.events.filter((e) => e.kind === 'failed').length, 3);
    assert.ok(store.events.some((e) => e.kind === 'tick'));
  });

  test('a start is refused at the daily limit but a running item is still checked', async () => {
    const store = memoryStore();
    for (let i = 0; i < 3; i++) store.events.push(ev('started', t0 - i * 1000));
    const memory = fakeMemory();
    const idle = await memory.write('shop', { kind: 'task', title: 'new' });
    const guard = createLoopGuard({ store, limits, tickMs: 300_000, now: () => t0 });
    const calls: string[] = [];
    const resume = createProjectResume({
      memory,
      guard,
      start: async (_p, entry) => {
        calls.push(entry.title);
        return { kind: 'running' };
      },
    });
    const paused = await resume.settle();
    assert.equal(paused.kind, 'paused');
    assert.deepEqual(calls, []);
    await memory.update('shop', idle.id, { status: 'in_progress' });
    const running = await resume.settle();
    assert.equal(running.kind, 'running');
    assert.deepEqual(calls, ['new']);
  });

  test('a started item is recorded, and a done item is recorded as finished', async () => {
    const store = memoryStore();
    const memory = fakeMemory();
    await memory.write('shop', { kind: 'task', title: 'one' });
    const guard = createLoopGuard({ store, limits, tickMs: 300_000, now: () => t0 });
    let outcome: StartOutcome = { kind: 'started' };
    const resume = createProjectResume({ memory, guard, start: async () => outcome });
    assert.equal((await resume.settle()).kind, 'started');
    outcome = { kind: 'done', result: 'ok' };
    await resume.settle();
    const kinds = store.events.map((e) => e.kind).filter((k) => k !== 'tick');
    assert.deepEqual(kinds, ['started', 'finished']);
  });

  test('a loop with no pass for too long is reported once, and a pass clears it', async () => {
    const store = memoryStore();
    let now = t0;
    const said: string[] = [];
    const guard = createLoopGuard({
      store,
      limits,
      tickMs: 300_000,
      now: () => now,
      hourOf: () => 3,
      notify: async (text) => void said.push(text),
    });
    now = t0 + 5 * 60_000;
    await guard.watch();
    assert.equal(said.length, 0);
    now = t0 + 12 * 60_000;
    await guard.watch();
    await guard.watch();
    assert.equal(said.length, 1);
    assert.match(said[0]!, /stalled/);
    await guard.tick();
    now += 13 * 60_000;
    await guard.watch();
    assert.equal(said.length, 2);
  });

  test('the digest goes out once a day after the set hour and only when something happened', async () => {
    const store = memoryStore();
    let now = t0;
    let hour24 = 19;
    const said: string[] = [];
    const guard = createLoopGuard({
      store,
      limits,
      tickMs: 300_000,
      now: () => now,
      hourOf: () => hour24,
      notify: async (text) => void said.push(text),
    });
    await guard.record('started', { project: 'shop', entryId: 'x' });
    await guard.tick();
    await guard.watch();
    assert.equal(said.length, 0);
    hour24 = 20;
    await guard.watch();
    await guard.watch();
    assert.equal(said.length, 1);
    assert.match(said[0]!, /1 started/);
    now += 24 * hour;
    await guard.tick();
    await guard.watch();
    assert.equal(said.length, 1);
    assert.equal(store.events.filter((e) => e.kind === 'digest').length, 2);
  });

  test('a notify failure does not stop the loop', async () => {
    const store = memoryStore();
    const logged: string[] = [];
    const guard = createLoopGuard({
      store,
      limits: { ...limits, maxFailures: 1 },
      tickMs: 300_000,
      now: () => t0,
      notify: async () => {
        throw new Error('down');
      },
      log: (event) => logged.push(event),
    });
    await guard.record('failed');
    assert.match((await guard.admit()) ?? '', /stopped after 1 failed/);
    assert.deepEqual(logged, ['loop_guard_notify']);
  });
});

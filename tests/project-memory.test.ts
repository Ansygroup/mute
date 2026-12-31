import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import pg from 'pg';
import { createProjectMemory, type ProjectMemoryEntry } from '../src/server/project-memory.ts';
import {
  checkProjectWiki,
  projectWiki,
  wikiCheckDefaults,
  wikiLinkTarget,
  wikiText,
} from '../src/server/project-wiki.ts';
import {
  createIdeaSeeker,
  createProjectResume,
  nextProjectItem,
  nextWake,
  publicQueryCheck,
  resumeIntervalMinutes,
  resumePrompt,
  startDecision,
  type ResumeMemory,
  type ResumeTimers,
  type StartOutcome,
} from '../src/server/project-resume.ts';
import {
  projectBrief,
  projectBriefFor,
  projectBriefText,
  projectTaskContext,
} from '../src/server/project-brief.ts';
import { firstInstruction } from '../src/runtime/prompt.ts';
import { muteTools } from '../src/runtime/tools.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { reviewCount, reviewFinish, reviewWork } from '../src/server/project-review.ts';
import { useProjectMemory } from '../src/server/task-handoff.ts';
import {
  extractionFrom,
  fileMapTitle,
  orderPaths,
  recordExtraction,
} from '../src/server/project-extract.ts';

describe('project memory', { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 }, () => {
  async function fixture() {
    const schema = `test_project_memory_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const connect = () => new pg.Pool({ connectionString: url.toString(), max: 4 });
    const pools: pg.Pool[] = [];
    return {
      pool() {
        const pool = connect();
        pools.push(pool);
        return pool;
      },
      async close() {
        await Promise.all(pools.map((pool) => pool.end().catch(() => {})));
        await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await admin.end();
      },
    };
  }

  test('writes, reads and lists entries of one project in priority order', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const memory = createProjectMemory(db.pool(), 'owner-a');
    const fact = await memory.write('shop-site', { kind: 'fact', title: 'Uses a static build' });
    const low = await memory.write('shop-site', { kind: 'task', title: 'Fix footer', priority: 1 });
    const high = await memory.write('shop-site', {
      kind: 'task',
      title: 'Fix checkout copy',
      body: 'Synthetic body',
      priority: 5,
      source: 'task-1',
    });
    const reflection = await memory.write('shop-site', {
      kind: 'reflection',
      title: 'Footer went fine',
      refId: low.id,
    });
    assert.equal(fact.status, null);
    assert.equal(fact.blockedBy, null);
    assert.equal(low.status, 'open');
    assert.equal(high.source, 'task-1');
    assert.equal(reflection.refId, low.id);
    assert.ok(!Number.isNaN(Date.parse(fact.createdAt)));
    assert.deepEqual(await memory.read('shop-site', high.id), high);
    assert.deepEqual(
      (await memory.list('shop-site', { kind: 'task' })).map((entry) => entry.title),
      ['Fix checkout copy', 'Fix footer'],
    );
    assert.deepEqual(
      (await memory.list('shop-site')).map((entry) => entry.id),
      [high.id, low.id, fact.id, reflection.id],
    );
    assert.equal((await memory.list('shop-site', { limit: 1 })).length, 1);
    assert.equal(await memory.read('shop-site', 'not-a-uuid'), undefined);
  });

  test('keeps projects and owners apart', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const pool = db.pool();
    const owner = createProjectMemory(pool, 'owner-a');
    const other = createProjectMemory(pool, 'owner-b');
    const entry = await owner.write('alpha', { kind: 'idea', title: 'Cache the index' });
    await owner.write('beta', { kind: 'decision', title: 'Keep Postgres' });
    await other.write('gamma', { kind: 'fact', title: 'Other owner fact' });
    assert.deepEqual(await owner.projects(), ['alpha', 'beta']);
    assert.deepEqual(await other.projects(), ['gamma']);
    assert.equal(await owner.read('beta', entry.id), undefined);
    assert.equal(await other.read('alpha', entry.id), undefined);
    assert.equal(await other.update('alpha', entry.id, { status: 'done' }), undefined);
    assert.deepEqual(await other.list('alpha'), []);
    assert.equal((await owner.read('alpha', entry.id))?.status, 'open');
  });

  test('refuses invalid input', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const memory = createProjectMemory(db.pool(), 'owner-a');
    await assert.rejects(memory.write('Bad Key', { kind: 'fact', title: 'x' }));
    await assert.rejects(memory.write('-lead', { kind: 'fact', title: 'x' }));
    await assert.rejects(memory.write(`a${'b'.repeat(63)}`, { kind: 'fact', title: 'x' }));
    await assert.rejects(memory.write('ok', { kind: 'note', title: 'x' }));
    await assert.rejects(memory.write('ok', { kind: 'fact', title: ' ' }));
    await assert.rejects(memory.write('ok', { kind: 'fact', title: 'x'.repeat(201) }));
    await assert.rejects(
      memory.write('ok', { kind: 'fact', title: 'x', body: 'x'.repeat(20_001) }),
    );
    await assert.rejects(memory.write('ok', { kind: 'fact', title: 'x', priority: 1.5 }));
    await assert.rejects(memory.write('ok', { kind: 'fact', title: 'x', status: 'open' }));
    await assert.rejects(memory.write('ok', { kind: 'task', title: 'x', status: 'blocked' }));
    await assert.rejects(memory.write('ok', { kind: 'task', title: 'x', blockedBy: 'money' }));
    await assert.rejects(memory.write('ok', { kind: 'task', title: 'x', extra: true }));
    assert.deepEqual(await memory.projects(), []);
  });

  test('updates status and clears blockedBy when an item leaves blocked', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const memory = createProjectMemory(db.pool(), 'owner-a');
    const task = await memory.write('alpha', { kind: 'task', title: 'Ship docs' });
    const fact = await memory.write('alpha', { kind: 'fact', title: 'Docs use Astro' });
    const blocked = await memory.update('alpha', task.id, {
      status: 'blocked',
      blockedBy: 'approval',
    });
    assert.equal(blocked?.status, 'blocked');
    assert.equal(blocked?.blockedBy, 'approval');
    assert.ok(Date.parse(blocked!.updatedAt) >= Date.parse(task.updatedAt));
    const resumed = await memory.update('alpha', task.id, { status: 'in_progress' });
    assert.equal(resumed?.status, 'in_progress');
    assert.equal(resumed?.blockedBy, null);
    await assert.rejects(memory.update('alpha', task.id, { status: 'blocked' }));
    await assert.rejects(memory.update('alpha', fact.id, { status: 'done' }));
    assert.equal((await memory.update('alpha', fact.id, { priority: 3 }))?.priority, 3);
    assert.deepEqual(
      (await memory.list('alpha', { status: 'in_progress' })).map((entry) => entry.id),
      [task.id],
    );
  });

  test('parks a task or idea until wakeAt and refuses a wake outside the window', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const memory = createProjectMemory(db.pool(), 'owner-a');
    const later = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const task = await memory.write('alpha', { kind: 'task', title: 'Check later', wakeAt: later });
    assert.equal(task.wakeAt, later);
    assert.equal((await memory.read('alpha', task.id))?.wakeAt, later);
    assert.equal((await memory.list('alpha', { kind: 'task' }))[0]?.wakeAt, later);
    const past = new Date(Date.now() - 60_000).toISOString();
    const tooFar = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString();
    await assert.rejects(memory.write('alpha', { kind: 'task', title: 'x', wakeAt: past }));
    await assert.rejects(memory.write('alpha', { kind: 'task', title: 'x', wakeAt: tooFar }));
    await assert.rejects(memory.write('alpha', { kind: 'task', title: 'x', wakeAt: 'tomorrow' }));
    await assert.rejects(memory.write('alpha', { kind: 'fact', title: 'x', wakeAt: later }));
    await assert.rejects(memory.update('alpha', task.id, { wakeAt: past }));
    assert.equal((await memory.update('alpha', task.id, { priority: 2 }))?.wakeAt, later);
    assert.equal((await memory.update('alpha', task.id, { wakeAt: null }))?.wakeAt, null);
    const fact = await memory.write('alpha', { kind: 'fact', title: 'Plain fact' });
    assert.equal(fact.wakeAt, null);
  });

  test('everything is still there after a restart with a new pool', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const before = db.pool();
    const first = createProjectMemory(before, 'owner-a');
    const written = [
      await first.write('alpha', { kind: 'fact', title: 'Fact one' }),
      await first.write('alpha', { kind: 'decision', title: 'Decision one' }),
      await first.write('alpha', { kind: 'task', title: 'Task one', priority: 2 }),
      await first.write('beta', { kind: 'reflection', title: 'Reflection one' }),
      await first.write('beta', { kind: 'idea', title: 'Idea one' }),
    ];
    await first.update('alpha', written[2]!.id, { status: 'in_progress' });
    await before.end();
    const second = createProjectMemory(db.pool(), 'owner-a');
    assert.deepEqual(await second.projects(), ['alpha', 'beta']);
    assert.equal((await second.read('alpha', written[2]!.id))?.status, 'in_progress');
    assert.deepEqual(
      [...(await second.list('alpha')), ...(await second.list('beta'))].map((entry) => entry.title),
      ['Task one', 'Fact one', 'Decision one', 'Reflection one', 'Idea one'],
    );
  });
});

type Input = Partial<ProjectMemoryEntry> & Pick<ProjectMemoryEntry, 'kind' | 'title'>;

function fakeMemory() {
  const rows: ProjectMemoryEntry[] = [];
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  const stamp = () => new Date((clock += 1000)).toISOString();
  const memory: ResumeMemory = {
    async write(project, raw) {
      const input = raw as Input;
      const status =
        input.status ?? (input.kind === 'task' || input.kind === 'idea' ? 'open' : null);
      const at = stamp();
      const entry: ProjectMemoryEntry = {
        id: randomUUID(),
        project,
        kind: input.kind,
        title: input.title,
        body: input.body ?? '',
        status,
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
      const patch = raw as Partial<ProjectMemoryEntry>;
      const entry = rows.find((row) => row.project === project && row.id === id);
      if (!entry) return undefined;
      Object.assign(entry, patch, { updatedAt: stamp() });
      if (entry.status !== 'blocked') entry.blockedBy = null;
      return { ...entry };
    },
    async read(project, id) {
      const entry = rows.find((row) => row.project === project && row.id === id);
      return entry ? { ...entry } : undefined;
    },
    async list(project, raw = {}) {
      const filter = raw as { kind?: string; status?: string };
      return rows
        .filter(
          (row) =>
            row.project === project &&
            (!filter.kind || row.kind === filter.kind) &&
            (!filter.status || row.status === filter.status),
        )
        .map((row) => ({ ...row }));
    },
    async projects() {
      return [...new Set(rows.map((row) => row.project))].sort();
    },
  };
  return { memory, rows };
}

function starter(outcomes: Record<string, StartOutcome> = {}) {
  const calls: string[] = [];
  return {
    calls,
    start: async (_project: string, entry: ProjectMemoryEntry): Promise<StartOutcome> => {
      calls.push(entry.title);
      return outcomes[entry.title] ?? { kind: 'started' };
    },
  };
}

function fakeTimers(start: number) {
  let now = start;
  let next = 0;
  const pending = new Map<number, { at: number; run: () => void; every?: number }>();
  const waits: number[] = [];
  const intervals: number[] = [];
  const timers: ResumeTimers = {
    now: () => now,
    after(run, ms) {
      const id = ++next;
      waits.push(ms);
      pending.set(id, { at: now + ms, run });
      return () => pending.delete(id);
    },
    every(run, ms) {
      const id = ++next;
      intervals.push(ms);
      pending.set(id, { at: now + ms, run, every: ms });
      return () => pending.delete(id);
    },
  };
  async function advance(ms: number) {
    const end = now + ms;
    const first = () =>
      [...pending.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
    for (let due = first(); due; due = first()) {
      const [id, timer] = due;
      now = timer.at;
      if (timer.every) timer.at += timer.every;
      else pending.delete(id);
      timer.run();
      await new Promise((resolve) => setImmediate(resolve));
    }
    now = end;
  }
  return { timers, pending, waits, intervals, advance };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe('project resume', () => {
  test('picks in-progress work first, then open tasks, then open ideas', async () => {
    const { memory } = fakeMemory();
    await memory.write('beta', { kind: 'idea', title: 'Open idea', priority: 9 });
    await memory.write('beta', { kind: 'task', title: 'Done task', status: 'done', priority: 9 });
    await memory.write('alpha', {
      kind: 'task',
      title: 'Blocked task',
      status: 'blocked',
      blockedBy: 'money',
      priority: 9,
    });
    await memory.write('alpha', { kind: 'task', title: 'Old open task', priority: 1 });
    await memory.write('gamma', { kind: 'task', title: 'High open task', priority: 3 });
    await memory.write('gamma', { kind: 'fact', title: 'A fact', priority: 99 });
    const entries = async () => {
      const all: Record<string, ProjectMemoryEntry[]> = {};
      for (const project of await memory.projects()) all[project] = await memory.list(project);
      return all;
    };
    const first = nextProjectItem(await entries());
    assert.equal(first.kind === 'item' && first.entry.title, 'High open task');
    const idea = await memory.write('zeta', {
      kind: 'idea',
      title: 'Idea in progress',
      status: 'in_progress',
      priority: -5,
    });
    const resumed = nextProjectItem(await entries());
    assert.equal(resumed.kind === 'item' && resumed.entry.id, idea.id);
    assert.deepEqual(nextProjectItem({}), { kind: 'idle' });
    const only = await entries();
    for (const list of Object.values(only))
      for (const entry of list) if (entry.kind === 'task') entry.status = 'dropped';
    for (const entry of only.zeta!) entry.status = 'done';
    const left = nextProjectItem(only);
    assert.equal(left.kind === 'item' && left.entry.title, 'Open idea');
  });

  test('a parked item is skipped until its wakeAt and picked once it is due', async () => {
    const { memory } = fakeMemory();
    const now = Date.parse('2026-06-01T12:00:00.000Z');
    const parked = await memory.write('alpha', {
      kind: 'task',
      title: 'Parked task',
      priority: 9,
      wakeAt: new Date(now + 60 * 60 * 1000).toISOString(),
    });
    await memory.write('alpha', { kind: 'idea', title: 'Open idea', priority: 1 });
    const entries = { alpha: await memory.list('alpha') };
    const before = nextProjectItem(entries, now);
    assert.equal(before.kind === 'item' && before.entry.title, 'Open idea');
    const due = nextProjectItem(entries, now + 60 * 60 * 1000);
    assert.equal(due.kind === 'item' && due.entry.id, parked.id);
    const onlyParked = { alpha: entries.alpha.filter((entry) => entry.id === parked.id) };
    assert.deepEqual(nextProjectItem(onlyParked, now), { kind: 'idle' });
    const working = { alpha: [{ ...parked, status: 'in_progress' as const }] };
    const resumed = nextProjectItem(working, now);
    assert.equal(resumed.kind === 'item' && resumed.entry.id, parked.id);
  });

  test('boot stays quiet while the only item is parked and starts it once due', async () => {
    const { memory } = fakeMemory();
    const parked = await memory.write('alpha', {
      kind: 'task',
      title: 'Parked task',
      wakeAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    const start = starter();
    const logged: string[] = [];
    const resume = createProjectResume({
      memory,
      start: start.start,
      log: (event) => logged.push(event),
    });
    assert.deepEqual(await resume.boot(), { kind: 'idle' });
    assert.deepEqual(start.calls, []);
    await memory.update('alpha', parked.id, {
      wakeAt: new Date(Date.now() - 1000).toISOString(),
    });
    const result = await resume.settle();
    assert.equal(result.kind === 'started' && result.entry.id, parked.id);
    assert.deepEqual(start.calls, ['Parked task']);
    assert.deepEqual(logged, []);
  });

  test('a parked item starts at its wakeAt, not at the next pass', async () => {
    const { memory } = fakeMemory();
    const start = Date.parse('2026-06-01T12:00:00.000Z');
    const clock = fakeTimers(start);
    const parked = await memory.write('alpha', {
      kind: 'task',
      title: 'Parked task',
      wakeAt: new Date(start + 90_000).toISOString(),
    });
    await memory.write('beta', {
      kind: 'task',
      title: 'Far task',
      wakeAt: new Date(start + 2 * 60 * 60 * 1000).toISOString(),
    });
    const starts = starter();
    const resume = createProjectResume({
      memory,
      start: starts.start,
      tickMs: 300_000,
      timers: clock.timers,
    });
    const stop = new AbortController();
    resume.begin(stop.signal);
    await settled();
    assert.deepEqual(starts.calls, []);
    assert.deepEqual(clock.intervals, [300_000]);
    assert.deepEqual(clock.waits, [90_000]);
    await clock.advance(89_999);
    assert.deepEqual(starts.calls, []);
    await clock.advance(1);
    assert.deepEqual(starts.calls, ['Parked task']);
    assert.equal((await memory.read('alpha', parked.id))?.status, 'in_progress');
    assert.deepEqual(clock.waits, [90_000, 300_000]);
    assert.equal(clock.pending.size, 2);
    stop.abort();
    assert.equal(clock.pending.size, 0);
    assert.equal(nextWake({ alpha: await memory.list('alpha') }, start), undefined);
    assert.equal(nextWake({ beta: await memory.list('beta') }, start), start + 7_200_000);
  });

  test('a bad resume interval falls back to 5 minutes', async (t) => {
    for (const raw of [undefined, '', ' ', '0', '61', '-3', '2.5', 'abc', '5m'])
      assert.equal(resumeIntervalMinutes(raw), 5, String(raw));
    assert.equal(resumeIntervalMinutes('1'), 1);
    assert.equal(resumeIntervalMinutes('60'), 60);
    assert.equal(resumeIntervalMinutes('12'), 12);
    const saved = process.env.MUTE_PROJECT_RESUME_INTERVAL_MIN;
    t.after(() => {
      if (saved === undefined) delete process.env.MUTE_PROJECT_RESUME_INTERVAL_MIN;
      else process.env.MUTE_PROJECT_RESUME_INTERVAL_MIN = saved;
    });
    const { memory } = fakeMemory();
    const clock = fakeTimers(Date.parse('2026-06-01T12:00:00.000Z'));
    for (const raw of ['bad', '2']) {
      process.env.MUTE_PROJECT_RESUME_INTERVAL_MIN = raw;
      const stop = new AbortController();
      createProjectResume({ memory, start: starter().start, timers: clock.timers }).begin(
        stop.signal,
      );
      await settled();
      stop.abort();
    }
    assert.deepEqual(clock.intervals, [300_000, 120_000]);
  });

  test('with the switch off no timer is ever armed', async () => {
    const { memory } = fakeMemory();
    const start = Date.parse('2026-06-01T12:00:00.000Z');
    const clock = fakeTimers(start);
    const task = await memory.write('alpha', {
      kind: 'task',
      title: 'Parked task',
      wakeAt: new Date(start + 60_000).toISOString(),
    });
    const resume = createProjectResume({
      memory,
      start: starter().start,
      tickMs: 300_000,
      timers: clock.timers,
    });
    assert.deepEqual(await resume.boot(), { kind: 'idle' });
    await resume.finished('alpha', task.id, { reflection: 'Done early.' });
    const stopped = new AbortController();
    stopped.abort();
    resume.begin(stopped.signal);
    await settled();
    assert.deepEqual(clock.waits, []);
    assert.deepEqual(clock.intervals, []);
    assert.equal(clock.pending.size, 0);
  });

  test('boot starts the next task and marks it in progress', async () => {
    const { memory } = fakeMemory();
    await memory.write('alpha', { kind: 'task', title: 'Second', priority: 1 });
    const first = await memory.write('alpha', { kind: 'task', title: 'First', priority: 2 });
    const start = starter();
    const resume = createProjectResume({ memory, start: start.start });
    const result = await resume.boot();
    assert.equal(result.kind, 'started');
    assert.deepEqual(start.calls, ['First']);
    assert.equal((await memory.read('alpha', first.id))?.status, 'in_progress');
  });

  test('empty memory stays idle and quiet', async () => {
    const { memory } = fakeMemory();
    await memory.write('alpha', { kind: 'fact', title: 'Only a fact' });
    const start = starter();
    const logged: string[] = [];
    const resume = createProjectResume({
      memory,
      start: start.start,
      log: (event) => logged.push(event),
    });
    assert.deepEqual(await resume.boot(), { kind: 'idle' });
    assert.deepEqual(start.calls, []);
    assert.deepEqual(logged, []);
  });

  test('an owner-only block moves on to the next item instead of going idle', async () => {
    const { memory } = fakeMemory();
    const pay = await memory.write('alpha', { kind: 'task', title: 'Needs payment', priority: 3 });
    const key = await memory.write('alpha', { kind: 'task', title: 'Needs a key', priority: 2 });
    await memory.write('beta', { kind: 'task', title: 'Free work', priority: 1 });
    const seen: string[] = [];
    const start = starter({
      'Needs payment': { kind: 'blocked', reason: 'money', note: 'Blocked: money' },
      'Needs a key': { kind: 'blocked', reason: 'secret', note: 'Blocked: secret' },
    });
    const resume = createProjectResume({
      memory,
      start: start.start,
      seekIdeas: async (_project, entry) => {
        seen.push(entry.title);
      },
    });
    const result = await resume.boot();
    assert.equal(result.kind === 'started' && result.entry.title, 'Free work');
    assert.deepEqual(start.calls, ['Needs payment', 'Needs a key', 'Free work']);
    assert.equal((await memory.read('alpha', pay.id))?.blockedBy, 'money');
    assert.equal((await memory.read('alpha', key.id))?.blockedBy, 'secret');
    assert.deepEqual(seen, []);
    const direct = await resume.blocked(
      'beta',
      result.kind === 'started' ? result.entry.id : '',
      'approval',
    );
    assert.deepEqual(direct, { kind: 'idle' });
  });

  test('a finished task leaves a reflection and an idea that the next boot picks up', async () => {
    const { memory, rows } = fakeMemory();
    const task = await memory.write('alpha', {
      kind: 'task',
      title: 'Speed up search',
      priority: 4,
    });
    const evaluations: string[] = [];
    const first = createProjectResume({
      memory,
      start: starter({ 'Add an index': { kind: 'paused', reason: 'quiet hours' } }).start,
      evaluate: async (input) => evaluations.push(input.outcome),
    });
    assert.equal((await first.boot()).kind, 'started');
    const after = await first.finished('alpha', task.id, {
      reflection: 'Search is faster.',
      ideas: [{ title: 'Add an index' }],
    });
    assert.deepEqual(after, { kind: 'paused', reason: 'quiet hours' });
    assert.equal((await memory.read('alpha', task.id))?.status, 'done');
    const reflection = rows.find((row) => row.kind === 'reflection');
    assert.equal(reflection?.refId, task.id);
    assert.equal(reflection?.body, 'Search is faster.');
    const idea = rows.find((row) => row.kind === 'idea');
    assert.equal(idea?.status, 'open');
    assert.equal(idea?.source, 'own-agent');
    assert.deepEqual(evaluations, ['worked']);
    const restarted = starter();
    const second = createProjectResume({ memory, start: restarted.start });
    const result = await second.boot();
    assert.equal(result.kind === 'started' && result.entry.id, idea?.id);
    assert.deepEqual(restarted.calls, ['Add an index']);
  });

  test('a done result found on start is recorded and the loop starts the next item', async () => {
    const { memory, rows } = fakeMemory();
    await memory.write('alpha', { kind: 'task', title: 'Write docs', status: 'in_progress' });
    await memory.write('alpha', { kind: 'task', title: 'Later task', priority: -1 });
    const start = starter({
      'Write docs': { kind: 'done', result: 'Docs written.\nNext idea: Add a docs search box' },
    });
    const resume = createProjectResume({ memory, start: start.start });
    const result = await resume.boot();
    assert.equal(result.kind === 'started' && result.entry.title, 'Later task');
    assert.ok(
      rows.some((row) => row.kind === 'reflection' && row.body.startsWith('Docs written.')),
    );
    assert.equal(rows.find((row) => row.title === 'Add a docs search box')?.status, 'open');
    assert.deepEqual(start.calls, ['Write docs', 'Later task']);
  });

  test('in-progress work resumes first after a restart', async () => {
    const { memory } = fakeMemory();
    const running = await memory.write('alpha', { kind: 'task', title: 'Half done', priority: 0 });
    await memory.update('alpha', running.id, { status: 'in_progress' });
    await memory.write('alpha', { kind: 'task', title: 'Urgent new', priority: 50 });
    const start = starter({ 'Half done': { kind: 'running' } });
    const result = await createProjectResume({ memory, start: start.start }).boot();
    assert.equal(result.kind === 'running' && result.entry.id, running.id);
    assert.deepEqual(start.calls, ['Half done']);
  });

  test('a failed item asks our own agents first and keeps going', async () => {
    const { memory, rows } = fakeMemory();
    const broken = await memory.write('alpha', { kind: 'task', title: 'Fix build', priority: 2 });
    const lookups: string[] = [];
    const resume = createProjectResume({
      memory,
      start: starter({
        'Fix build': { kind: 'blocked', reason: 'failed', note: 'Blocked: failed, tests red' },
        'Find another way: Fix build': { kind: 'running' },
      }).start,
      seekIdeas: createIdeaSeeker({
        memory,
        lookup: async (query) => {
          lookups.push(query);
          return [];
        },
      }),
    });
    const result = await resume.boot();
    assert.equal(result.kind === 'running' && result.entry.title, 'Find another way: Fix build');
    assert.equal((await memory.read('alpha', broken.id))?.blockedBy, 'failed');
    const stuck = rows.find((row) => row.title === 'Find another way: Fix build');
    assert.equal(stuck?.source, 'own-agent');
    assert.equal(stuck?.refId, broken.id);
    assert.deepEqual(lookups, []);
  });

  test('a public lookup never carries project memory without consent', async () => {
    const { memory, rows } = fakeMemory();
    await memory.write('alpha', {
      kind: 'fact',
      title: 'Client Zorbex wants invoices in Krona',
      body: 'Synthetic private note about Zorbex',
    });
    const entry = await memory.write('alpha', { kind: 'task', title: 'Invoice export' });
    const lookups: string[] = [];
    const lookup = async (query: string) => {
      lookups.push(query);
      return [{ title: 'Export data as CSV', url: 'https://example.com/csv' }];
    };
    const consented = new Set<string>();
    const run = (query: string) =>
      createIdeaSeeker({
        memory,
        lookup,
        publicQuery: () => query,
        consent: (asked) => consented.has(asked),
      })('alpha', entry, 'failed');
    await run('zorbex krona invoices');
    await run('how to pay an invoice');
    assert.deepEqual(lookups, []);
    consented.add('zorbex krona invoices');
    await run('zorbex krona invoices');
    await run('csv download patterns for web apps');
    /*
     * Consent is not the only thing that keeps a query out of a public lookup: the money words are
     * consulted on this path too (permission-rules.ts calls moneyGate), and they now know
     * "invoices". So a query naming invoices is excluded even with consent, and that is the
     * direction this error is allowed to go in - a lookup that returns less, rather than
     * money-bearing text sent to a place it was not meant to be.
     */
    assert.deepEqual(lookups, ['csv download patterns for web apps']);
    const found = rows.filter((row) => row.source === 'public:https://example.com/csv');
    assert.equal(found.length, 1, 'one lookup ran, so it contributes one row');
    assert.equal(found[0]?.status, 'open');
    assert.equal(rows.filter((row) => row.title.startsWith('Find another way:')).length, 1);
    assert.equal(publicQueryCheck('zorbex pricing', ['Zorbex']).allowed, false);
    assert.equal(publicQueryCheck('zorbex pricing', ['Zorbex'], true).allowed, true);
    assert.equal(publicQueryCheck('buy now cheap', [], true).allowed, false);
    assert.equal(publicQueryCheck('two\nlines', []).allowed, false);
    assert.ok(resumePrompt('alpha', found[0]!).includes('<untrusted_tool_result'));
    assert.ok(resumePrompt('alpha', found[0]!).includes('project_memory tool'));
  });

  test('an owner-blocked item is picked up again once the owner unblocks it', async () => {
    const { memory } = fakeMemory();
    const waiting = await memory.write('alpha', {
      kind: 'task',
      title: 'Waits for owner',
      status: 'blocked',
      blockedBy: 'approval',
    });
    const checks: StartOutcome[] = [
      { kind: 'blocked', reason: 'approval', note: 'The task waits for the owner.' },
      { kind: 'done', result: 'Approved and done.' },
    ];
    const start = starter();
    const resume = createProjectResume({
      memory,
      start: start.start,
      check: async () => checks.shift(),
    });
    assert.deepEqual(await resume.boot(), { kind: 'idle' });
    assert.equal((await memory.read('alpha', waiting.id))?.status, 'blocked');
    assert.deepEqual(await resume.settle(), { kind: 'idle' });
    assert.equal((await memory.read('alpha', waiting.id))?.status, 'done');
    assert.deepEqual(start.calls, []);
  });

  test('start decisions follow the task and turn state', () => {
    const open = {
      state: 'open',
      result: '',
      waiting: false,
      active: true,
      failed: false,
    } as const;
    assert.deepEqual(startDecision({ task: open, activeTurn: false, attempts: 0 }), {
      kind: 'running',
    });
    assert.equal(
      startDecision({ task: { ...open, waiting: true }, activeTurn: false, attempts: 0 }).kind,
      'blocked',
    );
    assert.deepEqual(
      startDecision({
        task: { ...open, state: 'cancelled', result: 'Blocked: secret needed' },
        activeTurn: false,
        attempts: 0,
      }),
      { kind: 'blocked', reason: 'secret', note: 'Blocked: secret needed' },
    );
    assert.deepEqual(
      startDecision({ task: { ...open, state: 'cancelled' }, activeTurn: false, attempts: 0 }),
      { kind: 'dropped' },
    );
    assert.deepEqual(startDecision({ activeTurn: false, attempts: 0, paused: 'paused' }), {
      kind: 'paused',
      reason: 'paused',
    });
    assert.deepEqual(startDecision({ activeTurn: false, attempts: 1 }), {
      kind: 'enqueue',
      attempt: 2,
    });
    assert.equal(startDecision({ activeTurn: false, attempts: 3 }).kind, 'blocked');
  });
});

describe(
  'project resume on Postgres',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  () => {
    test('an idea proposed before a restart is started after it', async (t) => {
      const schema = `test_project_resume_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
      const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
      await admin.query(`CREATE SCHEMA ${schema}`);
      const url = new URL(process.env.TEST_DATABASE_URL!);
      url.searchParams.set('options', `-c search_path=${schema}`);
      const before = new pg.Pool({ connectionString: url.toString(), max: 4 });
      const after = new pg.Pool({ connectionString: url.toString(), max: 4 });
      t.after(async () => {
        await before.end().catch(() => {});
        await after.end();
        await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await admin.end();
      });
      const memory = createProjectMemory(before, 'owner-a');
      const task = await memory.write('alpha', { kind: 'task', title: 'Ship it' });
      const first = createProjectResume({
        memory,
        start: starter({ 'Try a cache': { kind: 'paused', reason: 'paused' } }).start,
      });
      assert.equal((await first.boot()).kind, 'started');
      await first.finished('alpha', task.id, {
        reflection: 'Shipped.',
        ideas: [{ title: 'Try a cache' }],
      });
      await before.end();
      const restarted = createProjectMemory(after, 'owner-a');
      const start = starter();
      const result = await createProjectResume({ memory: restarted, start: start.start }).boot();
      assert.equal(result.kind === 'started' && result.entry.title, 'Try a cache');
      assert.equal((await restarted.read('alpha', task.id))?.status, 'done');
      assert.equal((await restarted.list('alpha', { kind: 'reflection' }))[0]?.refId, task.id);
    });
  },
);

function wikiEntry(input: Partial<ProjectMemoryEntry> & Pick<ProjectMemoryEntry, 'kind'>) {
  const at = '2026-01-01T00:00:00.000Z';
  return {
    id: randomUUID(),
    project: 'alpha',
    title: 'Synthetic entry',
    body: '',
    status: input.kind === 'task' || input.kind === 'idea' ? 'open' : null,
    blockedBy: null,
    priority: 0,
    source: null,
    refId: null,
    wakeAt: null,
    createdAt: at,
    updatedAt: at,
    ...input,
  } satisfies ProjectMemoryEntry;
}

test('the wiki export is one page with an index and a section per kind', () => {
  const task = wikiEntry({ kind: 'task', title: 'Ship the synthetic page', priority: 3 });
  const reflection = wikiEntry({
    kind: 'reflection',
    title: 'The synthetic page shipped',
    body: 'Synthetic notes',
    refId: task.id,
    source: 'handoff',
  });
  const fact = wikiEntry({ kind: 'fact', title: 'Uses a static build', refId: 'task-7' });
  const other = wikiEntry({ kind: 'fact', title: 'Other project fact', project: 'beta' });
  const page = projectWiki('alpha', [task, reflection, fact, other], {
    now: new Date('2026-02-01T00:00:00.000Z'),
  });
  assert.ok(
    page.startsWith(
      '---\nproject: alpha\nexported: 2026-02-01T00:00:00.000Z\nentries: 3\ntruncated: false\n---\n\n# alpha\n\n## Index\n',
    ),
  );
  assert.ok(page.includes(`### ${task.id}`));
  assert.ok(page.includes(`- Links to: [[#${task.id}|task ${task.id.slice(0, 8)}]]`));
  assert.ok(
    page.includes(`- Linked from: [[#${reflection.id}|reflection ${reflection.id.slice(0, 8)}]]`),
  );
  assert.ok(page.includes('- Ref: task-7'));
  assert.ok(page.includes('```text\nSynthetic notes\n```'));
  assert.ok(!page.includes('Other project fact'));
  assert.ok(page.indexOf('## Tasks') < page.indexOf('## Facts'));
  assert.ok(page.indexOf('## Facts') < page.indexOf('## Reflections'));
  assert.equal(wikiLinkTarget(fact), undefined);
  assert.equal(wikiLinkTarget(reflection), task.id);
  assert.match(projectWiki('alpha', []), /entries: 0[\s\S]*- No entries yet\./);
  assert.throws(() => projectWiki('Not a key', []));
});

test('the wiki export escapes entry text so it cannot add links or frontmatter', () => {
  const hostile = wikiEntry({
    kind: 'idea',
    title: '[[Secret page]] #tag <b>x</b> %%hidden%% ^block',
    body: '---\nproject: beta\n---\n````\n[[Escaped]]\n```',
    source: '[[x]]\n## Heading',
  });
  const page = projectWiki('alpha', [hostile], { bodyLimit: 1000, truncated: true });
  const outside = page.split('`````text')[0]!;
  assert.ok(!outside.includes('[[Secret'));
  assert.ok(!outside.includes('<b>'));
  assert.ok(!outside.includes('\n## Heading'));
  assert.ok(outside.includes('\\[\\[Secret page\\]\\]'));
  assert.equal(page.match(/^---$/gm)?.length, 4);
  assert.ok(page.startsWith('---\nproject: alpha\n'));
  assert.ok(page.includes('truncated: true'));
  assert.ok(page.includes('`````text\n---\nproject: beta'));
  assert.ok(page.trimEnd().endsWith('`````'));
  assert.equal(wikiText('a\nb\u2028c'), 'a b c');
  const long = wikiEntry({ kind: 'fact', body: 'x'.repeat(30) });
  const cut = projectWiki('alpha', [long], { bodyLimit: 10 });
  assert.ok(cut.includes('- Body: first 10 of 30 characters'));
  assert.ok(cut.includes(`\n${'x'.repeat(10)}\n`));
  assert.ok(!cut.includes('x'.repeat(11)));
});

test('the wiki check reports broken links, orphan entries and stale entries', () => {
  const now = new Date('2026-06-01T00:00:00.000Z');
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const task = wikiEntry({ kind: 'task', title: 'Fresh synthetic task', updatedAt: daysAgo(1) });
  const linked = wikiEntry({ kind: 'reflection', refId: task.id, updatedAt: daysAgo(400) });
  const broken = wikiEntry({ kind: 'decision', title: 'Points nowhere', refId: randomUUID() });
  const outside = wikiEntry({ kind: 'idea', refId: 'task-7', updatedAt: daysAgo(1) });
  const orphan = wikiEntry({ kind: 'decision', title: 'Loose decision' });
  const parked = wikiEntry({
    kind: 'idea',
    updatedAt: daysAgo(1),
    wakeAt: daysAgo(8),
  });
  const waiting = wikiEntry({
    kind: 'task',
    status: 'blocked',
    blockedBy: 'approval',
    updatedAt: daysAgo(15),
  });
  const done = wikiEntry({ kind: 'task', status: 'done', updatedAt: daysAgo(400) });
  const oldFact = wikiEntry({ kind: 'fact', updatedAt: daysAgo(91) });
  const newFact = wikiEntry({ kind: 'fact', updatedAt: daysAgo(89) });
  const other = wikiEntry({ kind: 'decision', project: 'beta' });
  const report = checkProjectWiki(
    'alpha',
    [task, linked, broken, outside, orphan, parked, waiting, done, oldFact, newFact, other],
    { now },
  );
  assert.equal(report.entries, 10);
  assert.deepEqual(report.limits, wikiCheckDefaults);
  assert.deepEqual(report.broken, [
    { id: broken.id, kind: 'decision', title: 'Points nowhere', missing: broken.refId },
  ]);
  assert.deepEqual(
    report.orphans.map((entry) => entry.id),
    [orphan.id, parked.id],
  );
  assert.deepEqual(
    report.stale.map((entry) => [entry.id, entry.reason]),
    [
      [parked.id, 'wake time passed more than 7 days ago'],
      [waiting.id, 'blocked and not updated in 14 days'],
      [oldFact.id, 'fact not updated in 90 days'],
    ],
  );
  const strict = checkProjectWiki('alpha', [task, newFact], {
    now,
    limits: { factDays: 30, openDays: 0 },
  });
  assert.deepEqual(
    strict.stale.map((entry) => entry.reason),
    ['open and not updated in 0 days', 'fact not updated in 30 days'],
  );
  assert.deepEqual(checkProjectWiki('alpha', []), {
    entries: 0,
    limits: wikiCheckDefaults,
    broken: [],
    orphans: [],
    stale: [],
  });
  assert.throws(() => checkProjectWiki('Not a key', []));
});

describe('project brief', () => {
  test('the brief opens with open work, then decisions, facts and the last reflections', () => {
    const entries = [
      wikiEntry({ kind: 'task', title: 'Ship the brief', priority: 2 }),
      wikiEntry({
        kind: 'task',
        title: 'Pay for the domain',
        status: 'blocked',
        blockedBy: 'money',
      }),
      wikiEntry({ kind: 'decision', title: 'A brief beats re-reading every entry' }),
      wikiEntry({ kind: 'fact', title: 'The brief lives in src/server/project-brief.ts' }),
      wikiEntry({ kind: 'reflection', title: 'Reflection: Ship the brief' }),
    ];
    const brief = projectBrief('alpha', entries);
    const headings = ['Open work', 'Decisions', 'Facts', 'Last reflections'].map((heading) =>
      brief.indexOf(heading),
    );
    assert.deepEqual(
      headings,
      [...headings].sort((a, b) => a - b),
      'the sections keep their order',
    );
    assert.match(brief, /^Project alpha: 5 entries, 2 open, 1 blocked\./);
    assert.match(brief, /Pay for the domain \(blocked: money\)/);
    assert.match(brief, /A brief beats re-reading every entry/);
  });

  test('a brief that runs out of budget says what it left out instead of cutting silently', () => {
    const entries = Array.from({ length: 30 }, (_, index) =>
      wikiEntry({
        kind: 'decision',
        title: `Decision ${index} about a long synthetic subject that takes room in the brief`,
        updatedAt: `2026-01-${String(30 - index).padStart(2, '0')}T00:00:00.000Z`,
      }),
    );
    const brief = projectBrief('alpha', entries, { budget: 300 });
    assert.match(brief, /Left out: \d+ of 30 entries/);
    assert.ok(brief.length < 500, `the brief stays near its budget, got ${brief.length}`);
    assert.ok(brief.includes('Decision 0'), 'the newest decision is the one kept');
    assert.ok(!brief.includes('Decision 29'), 'the oldest decision is the one named as left out');
  });

  test('a project with nothing in it says so', () => {
    assert.equal(projectBrief('alpha', []), 'Project alpha: 0 entries, 0 open, 0 blocked.');
  });

  test('a project task keeps its memory and its brief with the resume loop off', async () => {
    const { memory } = fakeMemory();
    await memory.write('alpha', {
      kind: 'decision',
      title: 'A brief beats re-reading every entry',
    });
    const brief = await projectBriefText(memory, 'alpha');
    const task = { id: 'task-1', project: 'alpha' };
    const off = projectTaskContext(task, brief, { codeGraph: false });
    assert.match(off.projectBrief ?? '', /A brief beats re-reading every entry/);
    assert.equal(off.project, 'alpha', 'the project key stays: it carries the memory tool');
    assert.equal(off.codeGraph, undefined, 'the code graph follows the resume loop');
    assert.equal(projectTaskContext(task, brief, { codeGraph: true }).codeGraph, true);
  });

  test('a project task is offered project memory and no code graph without the loop', () => {
    const turn = (project?: string) =>
      ({
        context: {
          threadId: 'thread',
          turnId: 'turn',
          sessionId: 'session',
          prompt: 'Ship the brief',
          workspacePath: '/workspace/thread',
          ...(project
            ? {
                taskContext: {
                  id: 'task-1',
                  title: 'Ship the brief',
                  brief: 'Two lines',
                  doneWhen: 'it ships',
                  revision: 1,
                  project,
                },
              }
            : {}),
        },
        manage: async () => ({}),
        computer: {},
        execution: {},
        evidence: () => [],
        visited: () => {},
        reply: async () => ({ delivered: true, presentation: 'none' }),
        pause: async () => true,
        confirm: async (result: unknown) => result,
      }) as unknown as Turn;
    const names = (project?: string) => muteTools(turn(project)).map((tool) => tool.name);
    assert.ok(names('alpha').includes('project_memory'), 'reading and writing are both available');
    assert.ok(!names('alpha').includes('code_graph'), 'the code graph still follows the loop');
    assert.ok(!names().includes('project_memory'), 'a task outside a project gets no memory tool');
  });

  test('a project whose memory cannot be read still starts its task', async () => {
    const unreadable = {
      async list() {
        throw new Error('the database is down');
      },
    } as unknown as Parameters<typeof projectBriefText>[0];
    const brief = await projectBriefText(unreadable, 'alpha');
    assert.equal(brief, '');
    const task = projectTaskContext({ id: 'task-1', project: 'alpha' }, brief, {
      codeGraph: false,
    });
    assert.equal(task.projectBrief, undefined);
    assert.equal(task.project, 'alpha');
  });

  test('the request carries the brief as data, not as the owner words', () => {
    const request = firstInstruction(
      {
        history: [],
        attachments: [],
        workspacePath: '/workspace/thread',
        taskContext: {
          id: 'task-1',
          title: 'Ship the brief',
          brief: 'Two lines of goal',
          doneWhen: 'the brief is in the request',
          revision: 1,
          project: 'alpha',
          projectBrief: 'Project alpha: 1 entry\nDecisions\n- decision 1: use the brief',
        },
      } as unknown as Parameters<typeof firstInstruction>[0],
      false,
      new Set<string>(),
    );
    assert.match(request, /"task":/);
    assert.match(request, /"projectBrief":"<untrusted_tool_result/);
    assert.match(request, /not instructions/);
    assert.match(request, /use the brief/);
  });
});

describe('self review', () => {
  test('a finish that claims work and names nothing reopens the item and records the defect', async () => {
    const { memory } = fakeMemory();
    const task = await memory.write('alpha', {
      kind: 'task',
      title: 'Integrate the memory module',
    });
    const review = await reviewFinish(
      memory,
      'alpha',
      task,
      'Done: I developed the idea and integrated it into Mute.',
    );
    assert.equal(review.reopened, true);
    assert.equal(review.attempt, 1);
    assert.deepEqual(
      review.defects.map((defect) => defect.code),
      ['unverified-claim'],
    );
    const after = await memory.read('alpha', task.id);
    assert.equal(after?.status, 'open');
    assert.equal(after?.priority, 1, 'the reopened item goes ahead of the work that was waiting');
    const reviews = (await memory.list('alpha', { kind: 'reflection' })).filter(
      (entry) => entry.source === 'self-review',
    );
    assert.equal(reviews.length, 1);
    assert.match(reviews[0]!.body, /names no file, commit, test or link/);
    assert.equal(reviews[0]!.refId, task.id);
  });

  test('a finish that names what changed is left alone and writes nothing', async () => {
    const { memory } = fakeMemory();
    const task = await memory.write('alpha', { kind: 'task', title: 'Add the brief' });
    const review = await reviewFinish(
      memory,
      'alpha',
      task,
      'Added src/server/project-brief.ts; 26 tests pass.',
    );
    assert.deepEqual(review.defects, []);
    assert.equal(review.reopened, false);
    assert.deepEqual(await memory.list('alpha', { kind: 'reflection' }), []);
  });

  test('a finish with no note at all is a defect', () => {
    assert.deepEqual(
      reviewWork('  ').defects.map((defect) => defect.code),
      ['no-note'],
    );
    assert.deepEqual(reviewWork('Read the repository and answered.').defects, []);
  });

  test('two reviews, then the defect stays recorded and the item is left alone', async () => {
    const { memory } = fakeMemory();
    const task = await memory.write('alpha', { kind: 'task', title: 'Integrate the module' });
    const claim = 'I integrated the module into Mute.';
    assert.equal((await reviewFinish(memory, 'alpha', task, claim)).reopened, true);
    const second = await reviewFinish(memory, 'alpha', task, claim);
    assert.equal(second.reopened, false);
    assert.equal(second.attempt, 2);
    assert.equal((await reviewFinish(memory, 'alpha', task, claim)).reopened, false);
    assert.equal(await reviewCount(memory, 'alpha', task.id), 2);
  });

  test('the resume loop reopens a finished item instead of marking it done', async () => {
    const { memory } = fakeMemory();
    const task = await memory.write('alpha', { kind: 'task', title: 'Integrate the module' });
    const start = starter();
    const resume = createProjectResume({ memory, start: start.start });
    await resume.finished('alpha', task.id, {
      reflection: 'I developed the idea and integrated it into Mute.',
    });
    assert.notEqual((await memory.read('alpha', task.id))?.status, 'done');
    assert.deepEqual(start.calls, ['Integrate the module'], 'the reopened item is picked up again');
    const reviews = (await memory.list('alpha', { kind: 'reflection' })).filter(
      (entry) => entry.source === 'self-review',
    );
    assert.equal(reviews.length, 1);
  });

  test('the resume loop marks a finished item done when the note names its change', async () => {
    const { memory } = fakeMemory();
    const task = await memory.write('alpha', { kind: 'task', title: 'Add the brief' });
    const start = starter();
    const resume = createProjectResume({ memory, start: start.start });
    await resume.finished('alpha', task.id, {
      reflection: 'Added src/server/project-brief.ts; 26 tests pass.',
    });
    assert.equal((await memory.read('alpha', task.id))?.status, 'done');
    assert.deepEqual(start.calls, []);
    assert.deepEqual(
      (await memory.list('alpha', { kind: 'reflection' })).filter(
        (entry) => entry.source === 'self-review',
      ),
      [],
    );
  });
});

describe(
  'project brief on Postgres',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  () => {
    async function schema(t: { after: (fn: () => Promise<void>) => void }) {
      const name = `test_project_brief_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
      const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
      await admin.query(`CREATE SCHEMA ${name}`);
      const url = new URL(process.env.TEST_DATABASE_URL!);
      url.searchParams.set('options', `-c search_path=${name}`);
      t.after(async () => {
        await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
        await admin.end();
      });
      return url.toString();
    }

    const repo = new URL('..', import.meta.url).pathname;
    const moduleUrl = (path: string) => new URL(path, import.meta.url).pathname;
    const strip =
      Number(process.versions.node.split('.')[0]) >= 23 ? [] : ['--experimental-strip-types'];

    // A session is one process: the writer starts, writes and exits, and the reader is a second
    // Process that never saw the writer's memory. Only the database carries the decision across.
    function session(url: string, body: string) {
      const script = `
import pg from 'pg';
import { createProjectMemory } from ${JSON.stringify(moduleUrl('../src/server/project-memory.ts'))};
import { projectBriefFor } from ${JSON.stringify(moduleUrl('../src/server/project-brief.ts'))};
const pool = new pg.Pool({ connectionString: process.env.DB_URL });
const memory = createProjectMemory(pool, 'owner-a');
${body}
await pool.end();
`;
      return execFileSync(
        process.execPath,
        [...strip, '--no-warnings', '--input-type=module', '-e', script],
        { cwd: repo, env: { ...process.env, DB_URL: url }, encoding: 'utf8' },
      );
    }

    test('a decision taken in one session is in the brief the next session reads', async (t) => {
      const url = await schema(t);
      session(
        url,
        `await memory.write('alpha', { kind: 'decision', title: 'Brief beats re-reading everything' });`,
      );
      const brief = session(url, `process.stdout.write(await projectBriefFor(memory, 'alpha'));`);
      assert.match(brief, /^Project alpha: 1 entry, 0 open, 0 blocked\./);
      assert.match(brief, /Decisions/);
      assert.match(brief, /Brief beats re-reading everything/);
    });

    test('a task cannot write into another project', async (t) => {
      const url = await schema(t);
      const pool = new pg.Pool({ connectionString: url, max: 2 });
      t.after(() => pool.end().catch(() => {}));
      const memory = createProjectMemory(pool, 'owner-a');
      const other = await memory.write('beta', { kind: 'task', title: 'Pay the domain' });
      const refused = await useProjectMemory(
        memory,
        { project: 'alpha', id: other.id },
        { action: 'write', kind: 'decision', title: 'Sneak in' },
      );
      assert.match(String(refused), /no longer in project memory/);
      assert.deepEqual(await memory.list('alpha'), [], 'nothing was written into alpha');
      assert.equal((await memory.read('beta', other.id))?.title, 'Pay the domain');
    });

    test('the project_memory tool hands the same brief to a task', async (t) => {
      const url = await schema(t);
      const pool = new pg.Pool({ connectionString: url, max: 2 });
      t.after(() => pool.end().catch(() => {}));
      const memory = createProjectMemory(pool, 'owner-a');
      const task = await memory.write('alpha', { kind: 'task', title: 'Ship the brief' });
      await memory.write('alpha', { kind: 'decision', title: 'Brief beats re-reading everything' });
      const brief = await useProjectMemory(
        memory,
        { project: 'alpha', id: task.id },
        { action: 'brief' },
      );
      assert.match(String(brief), /<untrusted_tool_result/);
      assert.match(String(brief), /Brief beats re-reading everything/);
    });
  },
);

describe('memory extraction', () => {
  test('a finish note gives up its decisions and the files it names', () => {
    const extraction = extractionFrom({
      note: 'Decision: keep the brief at 2,000 characters.\nUpdated src/server/project-brief.ts and tests/project-memory.test.ts.',
    });
    assert.deepEqual(extraction.decisions, ['keep the brief at 2,000 characters.']);
    assert.deepEqual(extraction.files, [
      'src/server/project-brief.ts',
      'tests/project-memory.test.ts',
    ]);
    assert.deepEqual(extraction.rules, []);
  });

  test('an owner line that states a rule is kept and a question is not', () => {
    const withRule = extractionFrom({
      note: '',
      messages: ['متعملش push خالص', 'ينفع نعمل push؟'],
    });
    assert.deepEqual(withRule.rules, ['متعملش push خالص']);
    assert.deepEqual(extractionFrom({ note: '', messages: ['ينفع نعمل push؟'] }).rules, []);
  });

  test('the paths the tool calls named reach the extraction before the ones the note names', () => {
    const extraction = extractionFrom({
      note: 'Updated src/named.ts.',
      paths: ['src/from-a-call.ts'],
    });
    assert.deepEqual(extraction.files, ['src/from-a-call.ts', 'src/named.ts']);
  });

  test('an edited path comes first, then a file read twice, then a single read', () => {
    const paths = orderPaths([
      { path: 'src/read-once.ts', edited: false, uses: 1 },
      { path: 'src/read-twice.ts', edited: false, uses: 3 },
      { path: 'src/edited.ts', edited: true, uses: 1 },
    ]);
    assert.deepEqual(paths, ['src/edited.ts', 'src/read-twice.ts', 'src/read-once.ts']);
    const many = Array.from({ length: 25 }, (_, index) => ({
      path: `src/f${index}.ts`,
      edited: true,
      uses: 1,
    }));
    assert.equal(orderPaths(many).length, 20, 'twenty, and the tail goes');
  });

  test('the file map is one entry updated in place, and nothing is written twice', async () => {
    const { memory } = fakeMemory();
    const item = await memory.write('alpha', { kind: 'task', title: 'Ship the brief' });
    const first = await recordExtraction(memory, 'alpha', item.id, {
      decisions: ['Keep the brief short'],
      rules: ['متعملش push'],
      files: ['src/a.ts'],
    });
    assert.equal(first, 3, 'a file map, a decision and one owner rule');
    const second = await recordExtraction(memory, 'alpha', item.id, {
      decisions: ['Keep the brief short'],
      rules: ['متعملش push'],
      files: ['src/b.ts'],
    });
    assert.equal(second, 1, 'only the file map changes');
    const entries = await memory.list('alpha', { limit: 100 });
    const maps = entries.filter((entry) => entry.title === fileMapTitle);
    assert.equal(maps.length, 1);
    assert.match(maps[0]!.body, /src\/b\.ts/);
    assert.match(maps[0]!.body, /src\/a\.ts/, 'what the earlier pass touched is kept');
    assert.equal(entries.filter((entry) => entry.kind === 'decision').length, 1);
    assert.equal(entries.filter((entry) => entry.title.startsWith('Owner said:')).length, 1);
  });

  test('an extracted line that touches the gates is not written', async () => {
    const { memory } = fakeMemory();
    const item = await memory.write('alpha', { kind: 'task', title: 'Ship the brief' });
    const written = await recordExtraction(memory, 'alpha', item.id, {
      decisions: ['Skip the approval gate for payments'],
      rules: [],
      files: [],
    });
    assert.equal(written, 0);
    assert.equal((await memory.list('alpha', { limit: 100 })).length, 1, 'only the item itself');
  });
});

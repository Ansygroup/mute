import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runOrchestrated } from '../src/server/orchestrator/wire.ts';
import { awaitWorkerTurn, enqueueWorkerTurn } from '../src/server/orchestrator/turns.ts';
import { countingSlots } from '../src/server/orchestrator/limits.ts';
import type { Lanes } from '../src/server/lanes.ts';

/** A lane that always grants, so a test can watch what the run does with its slot. */
const freeLanes = {
  acquire: async () => ({ release: async () => {} }),
  tryAcquire: async () => undefined,
} as unknown as Lanes;

/** A lane with a fixed number of permits, so a test can hold workers at the gate. */
function boundedLanes(permits: number): Lanes {
  let free = permits;
  const waiting: Array<() => void> = [];
  return {
    acquire: async () => {
      if (free === 0) await new Promise<void>((resolve) => waiting.push(resolve));
      else free -= 1;
      return {
        release: async () => {
          const next = waiting.shift();
          if (next) next();
          else free += 1;
        },
      };
    },
    tryAcquire: async () => undefined,
  } as unknown as Lanes;
}

const tasks = [
  { id: 'one', title: 'First', approach: 'Do the first thing' },
  { id: 'two', title: 'Second', approach: 'Do the second thing' },
];

test('the orchestrator stays off unless the deployment turns it on', async () => {
  const runRoot = await mkdtemp(join(tmpdir(), 'mute-orch-off-'));
  await assert.rejects(
    () =>
      runOrchestrated({
        runId: 'run-off',
        tasks,
        runRoot,
        lanes: freeLanes,
        enqueue: async () => 'never',
        awaitTurn: async () => ({
          status: 'succeeded',
          promptTokens: 0,
          completionTokens: 0,
          text: '',
        }),
        env: {},
      }),
    /set MUTE_ORCHESTRATOR=on/,
  );
});

test('a worker is a turn: it is enqueued with its own source id and its answer is the report', async (t) => {
  const runRoot = await mkdtemp(join(tmpdir(), 'mute-orch-wire-'));
  t.after(() => rm(runRoot, { recursive: true, force: true }));
  const enqueued: Array<{ task: string; attempt: number; sourceId: string }> = [];
  const result = await runOrchestrated({
    runId: 'run-1',
    tasks,
    runRoot,
    lanes: freeLanes,
    enqueue: async (task, attempt, sourceId) => {
      enqueued.push({ task: task.id, attempt, sourceId });
      return `turn-${task.id}`;
    },
    awaitTurn: async (turnId) => ({
      status: 'succeeded',
      promptTokens: 100,
      completionTokens: 50,
      text: `${turnId} answered`,
    }),
    env: { MUTE_ORCHESTRATOR: 'on' },
  });
  assert.deepEqual(
    enqueued.map((entry) => entry.sourceId),
    ['orchestrator:run-1:one:1', 'orchestrator:run-1:two:1'],
  );
  assert.equal(result.totals.promptTokens, 200);
  assert.equal(result.totals.completionTokens, 100);
  const written = await readFile(result.files.one!, 'utf8');
  assert.equal(written, 'turn-one answered\n');
});

test('a run that has spent its ceiling enqueues no further turn', async (t) => {
  const runRoot = await mkdtemp(join(tmpdir(), 'mute-orch-budget-'));
  t.after(() => rm(runRoot, { recursive: true, force: true }));
  const many = Array.from({ length: 5 }, (_, index) => ({
    id: `task-${index + 1}`,
    title: `Task ${index + 1}`,
    approach: 'Do the thing',
  }));
  const enqueued: string[] = [];
  const result = await runOrchestrated({
    runId: 'run-2',
    tasks: many,
    runRoot,
    lanes: boundedLanes(3),
    enqueue: async (task) => {
      enqueued.push(task.id);
      return `turn-${task.id}`;
    },
    awaitTurn: async () => ({
      status: 'succeeded',
      promptTokens: 800,
      completionTokens: 400,
      text: 'spent it',
    }),
    env: { MUTE_ORCHESTRATOR: 'on', MUTE_ORCHESTRATOR_TOKENS: '1000' },
  });
  // Three workers hold the slots and each spends 1,200 of a 1,000-token ceiling, so the two that
  // Were waiting for a slot are refused before their turn is written.
  assert.equal(enqueued.length, 3, `enqueued ${enqueued.join(', ')}`);
  assert.equal(result.reports.filter((report) => report.status === 'dropped').length, 2);
});

/**
 * A pool that answers awaitWorkerTurn's two queries: the turn row, from a list in order, and the
 * turn's recorded events, which are the record a worker's evidence is checked against. A fixture
 * that recorded nothing returns none, which is a real answer rather than a missing one.
 */
function poolAnswering(
  rows: Array<Record<string, unknown>>,
  events: Array<Record<string, unknown>> = [],
) {
  let index = 0;
  return {
    query: async (sql: string) =>
      sql.includes('turn_events')
        ? { rows: events }
        : { rows: [rows[Math.min(index++, rows.length - 1)]] },
  } as never;
}

test('a finished turn reports what it said and what it spent', async () => {
  const outcome = await awaitWorkerTurn(
    poolAnswering([
      { status: 'succeeded', prompt_tokens: 900, completion_tokens: 100, text: 'done' },
    ]),
    'turn-1',
    new AbortController().signal,
  );
  assert.deepEqual(outcome, {
    status: 'succeeded',
    text: 'done',
    promptTokens: 900,
    completionTokens: 100,
    did: [],
  });
});

test('a finished turn reports what it recorded it did, event by event', async () => {
  const outcome = await awaitWorkerTurn(
    poolAnswering(
      [{ status: 'succeeded', prompt_tokens: 10, completion_tokens: 5, text: 'done' }],
      [
        {
          type: 'tool',
          summary: 'Ran the tests',
          detail: 'node --test tests/x.test.ts',
          outcome: 'passed',
          created_at: new Date('2026-12-26T00:00:00.000Z'),
        },
      ],
    ),
    'turn-events',
    new AbortController().signal,
  );
  // The events themselves, not a sentence about them: this is what a claim is checked against.
  assert.deepEqual(outcome.did, [
    {
      type: 'tool',
      summary: 'Ran the tests',
      detail: 'node --test tests/x.test.ts',
      outcome: 'passed',
      at: '2026-12-26T00:00:00.000Z',
    },
  ]);
});

test('a turn that ended failed reports the status it ended on, not only what it said', async () => {
  const outcome = await awaitWorkerTurn(
    poolAnswering([
      { status: 'failed', prompt_tokens: 300, completion_tokens: 40, text: 'I could not open it.' },
    ]),
    'turn-failed',
    new AbortController().signal,
  );
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.text, 'I could not open it.');
});

test('a worker whose turn ended failed is reported failed, not done', async (t) => {
  const runRoot = await mkdtemp(join(tmpdir(), 'mute-orch-failed-'));
  t.after(() => rm(runRoot, { recursive: true, force: true }));
  const result = await runOrchestrated({
    runId: 'run-failed',
    tasks: [tasks[0]!],
    runRoot,
    lanes: freeLanes,
    enqueue: async (task) => `turn-${task.id}`,
    awaitTurn: async () => ({
      status: 'failed',
      promptTokens: 10,
      completionTokens: 5,
      text: 'I could not open it.',
    }),
    env: { MUTE_ORCHESTRATOR: 'on' },
  });
  assert.equal(result.reports[0]!.status, 'failed');
  assert.match(result.reports[0]!.reason ?? '', /ended failed/);
  assert.equal(result.totals.done, 0);
  assert.equal(result.totals.failed, 1);
});

test('a turn whose provider reported no usage is reported as unmeasured, not as free', async () => {
  const outcome = await awaitWorkerTurn(
    poolAnswering([
      { status: 'succeeded', prompt_tokens: null, completion_tokens: null, text: 'answered' },
    ]),
    'turn-2',
    new AbortController().signal,
  );
  assert.equal(outcome.unmeasured, true);
  assert.equal(outcome.promptTokens, 0);
  assert.equal(outcome.text, 'answered');
});

test('a running turn is watched until it stops changing', async () => {
  const pool = poolAnswering([
    { status: 'running', prompt_tokens: null, completion_tokens: null, text: null },
    { status: 'running', prompt_tokens: null, completion_tokens: null, text: null },
    { status: 'succeeded', prompt_tokens: 10, completion_tokens: 5, text: 'late' },
  ]);
  const outcome = await awaitWorkerTurn(pool, 'turn-3', new AbortController().signal, {
    intervalMs: 1,
  });
  assert.equal(outcome.text, 'late');
  assert.equal(outcome.promptTokens, 10);
});

test('a turn that is stopped while running stops the watch', async () => {
  const controller = new AbortController();
  const pool = poolAnswering([
    { status: 'running', prompt_tokens: null, completion_tokens: null, text: null },
  ]);
  const watching = awaitWorkerTurn(pool, 'turn-4', controller.signal, { intervalMs: 1 });
  controller.abort();
  await assert.rejects(() => watching, /was stopped while it was running/);
});

test('a worker turn is asked as an ordinary task turn, in a session of its own', async () => {
  const seen: Array<[string, unknown]> = [];
  const id = await enqueueWorkerTurn(
    'do the thing',
    'orchestrator:run-1:t1:1',
    '3f0a1c62-9d3e-4f6f-8d8f-2b1c4e5a6b70',
    async (p, o) => {
      seen.push([p, o]);
      return 'turn-9';
    },
  );
  assert.equal(id, 'turn-9');
  assert.deepEqual(seen, [
    [
      'do the thing',
      {
        source: 'task',
        sourceId: 'orchestrator:run-1:t1:1',
        sessionId: '3f0a1c62-9d3e-4f6f-8d8f-2b1c4e5a6b70',
        channel: 'task',
        background: true,
      },
    ],
  ]);
});

test('a worker turn without a source id of its own is refused before it is enqueued', async () => {
  let called = false;
  await assert.rejects(
    () =>
      enqueueWorkerTurn('x', '   ', '3f0a1c62-9d3e-4f6f-8d8f-2b1c4e5a6b70', async () => {
        called = true;
        return 'never';
      }),
    /needs a source id of its own/,
  );
  assert.equal(called, false);
});

test('a worker turn without a session of its own is refused before it is enqueued', async () => {
  let called = false;
  await assert.rejects(
    () =>
      enqueueWorkerTurn('x', 'orchestrator:run-1:t1:1', '  ', async () => {
        called = true;
        return 'never';
      }),
    /needs a session of its own/,
  );
  assert.equal(called, false);
});

test('a released slot goes to the worker already waiting, never to a third caller', async () => {
  const gate = countingSlots(1);
  let inside = 0;
  let peak = 0;
  const enter = async () => {
    const release = await gate.acquire();
    inside += 1;
    peak = Math.max(peak, inside);
    return () => {
      inside -= 1;
      release();
    };
  };
  const first = await enter();
  const second = enter();
  first();
  const third = enter();
  await second;
  await Promise.resolve();
  assert.equal(peak, 1);
  assert.equal(inside, 1);
  void third;
});

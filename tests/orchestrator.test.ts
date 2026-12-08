import assert from 'node:assert/strict';
import test from 'node:test';
import { runTotals, type WorkerReport } from '../src/server/orchestrator/accounting.ts';
import { dispatch, type TaskSpec } from '../src/server/orchestrator/dispatch.ts';
import { orchestratorEnabled } from '../src/server/orchestrator/flag.ts';
import { workerPaths, workerToolSurface } from '../src/server/orchestrator/isolation.ts';
import { createWorkerPool } from '../src/server/orchestrator/pool.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('the pool never runs more workers than the cap', async () => {
  const pool = createWorkerPool(2);
  let live = 0;
  let peak = 0;
  const job = async () => {
    live++;
    peak = Math.max(peak, live);
    await wait(10);
    live--;
  };
  await Promise.all(Array.from({ length: 6 }, () => pool.run(job)));
  assert.equal(peak, 2);
  assert.deepEqual(pool.stats(), { live: 0, queued: 0, maxLive: 2 });
});

test('queued workers start in the order they arrived', async () => {
  const pool = createWorkerPool(1);
  const order: number[] = [];
  await Promise.all(
    [1, 2, 3].map((id) =>
      pool.run(async () => {
        order.push(id);
        await wait(5);
      }),
    ),
  );
  assert.deepEqual(order, [1, 2, 3]);
});

test('the pool refuses a cap below one', () => {
  assert.throws(() => createWorkerPool(0), /at least one/);
});

test('each worker gets its own workspace, files and browser profile', () => {
  const one = workerPaths('/runs/r1', 'worker-a');
  const two = workerPaths('/runs/r1', 'worker-b');
  assert.notEqual(one.workspace, two.workspace);
  assert.notEqual(one.browserProfile, two.browserProfile);
  assert.match(one.browserProfile, /worker-a\/browser$/);
});

test('a worker id that could escape the run folder is refused', () => {
  assert.throws(() => workerPaths('/runs/r1', '../escape'), /lowercase letters/);
  assert.throws(() => workerPaths('/runs/r1', 'Upper'), /lowercase letters/);
});

test('a worker only sees the tools it was given', () => {
  assert.deepEqual(workerToolSurface(['a', 'b', 'c'], ['c', 'a', 'z']), ['a', 'c']);
});

test('the run totals are the sum of what each worker reported', () => {
  const reports: WorkerReport[] = [
    { workerId: 'w1', taskId: 't1', attempts: 1, status: 'done', wallMs: 900, promptTokens: 100, completionTokens: 50, summary: 'ok' },
    { workerId: 'w2', taskId: 't2', attempts: 2, status: 'dropped', wallMs: 400, promptTokens: 0, completionTokens: 0, summary: 'stopped', reason: 'timeout' },
  ];
  const totals = runTotals(reports);
  assert.equal(totals.workers, 2);
  assert.equal(totals.done, 1);
  assert.equal(totals.dropped, 1);
  assert.equal(totals.wallMs, 1300);
  assert.equal(totals.longestWorkerMs, 900);
  assert.equal(totals.tokens, 150);
});

const tasks: TaskSpec[] = [
  { id: 't1', title: 'read the file', approach: 'open it' },
  { id: 't2', title: 'summarise it', approach: 'skim it' },
];

test('two workers each report and the run adds them up', async () => {
  const result = await dispatch(tasks, {
    maxLive: 2,
    run: async (task) => ({ wallMs: 120, promptTokens: 10, completionTokens: 5, summary: `${task.id} done` }),
  });
  assert.deepEqual(result.reports.map((report) => report.status), ['done', 'done']);
  assert.equal(result.totals.wallMs, 240);
  assert.equal(result.totals.tokens, 30);
});

test('a failed worker is tried again with a different approach', async () => {
  const seen: string[] = [];
  const result = await dispatch([tasks[0]!], {
    maxLive: 1,
    run: async (task, attempt) => {
      seen.push(task.approach);
      if (attempt === 1) throw new Error('the page would not open');
      return { wallMs: 50, promptTokens: 1, completionTokens: 1, summary: 'worked the second time' };
    },
  });
  assert.equal(result.reports[0]!.status, 'done');
  assert.equal(result.reports[0]!.attempts, 2);
  assert.match(seen[1]!, /different approach/);
  assert.match(seen[1]!, /would not open/);
});

test('one worker dying does not kill the run', async () => {
  const result = await dispatch(tasks, {
    maxLive: 2,
    run: async (task) => {
      if (task.id === 't1') throw new Error('the file was not there');
      return { wallMs: 30, promptTokens: 2, completionTokens: 2, summary: 'done' };
    },
  });
  assert.equal(result.reports[0]!.status, 'dropped');
  assert.match(result.reports[0]!.reason ?? '', /not there/);
  assert.equal(result.reports[1]!.status, 'done');
  assert.equal(result.totals.dropped, 1);
});

test('a worker that hangs is stopped and dropped with a reason', async () => {
  const result = await dispatch([tasks[0]!], {
    maxLive: 1,
    timeoutMs: 40,
    run: async () => {
      await wait(5_000);
      return { wallMs: 5_000, promptTokens: 0, completionTokens: 0, summary: 'never' };
    },
  });
  assert.equal(result.reports[0]!.status, 'dropped');
  assert.match(result.reports[0]!.reason ?? '', /stopped|passed/);
});

test('every task is reported once, in the order it was given', async () => {
  const seen: string[] = [];
  const result = await dispatch(tasks, {
    maxLive: 1,
    onReport: (report) => seen.push(report.taskId),
    run: async (task) => ({ wallMs: 10, promptTokens: 0, completionTokens: 0, summary: task.id }),
  });
  assert.deepEqual(seen, ['t1', 't2']);
  assert.deepEqual(result.reports.map((report) => report.taskId), ['t1', 't2']);
});

test('the orchestrator stays off unless the deployment turns it on', () => {
  assert.equal(orchestratorEnabled({}), false);
  assert.equal(orchestratorEnabled({ NOD_ORCHESTRATOR: 'on' }), true);
});

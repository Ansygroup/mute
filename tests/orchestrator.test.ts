import assert from 'node:assert/strict';
import test from 'node:test';
import { runTotals, type WorkerReport } from '../src/server/orchestrator/accounting.ts';
import { dispatch, type SlotGate, type TaskSpec } from '../src/server/orchestrator/dispatch.ts';
import { orchestratorEnabled } from '../src/server/orchestrator/flag.ts';
import { workerPaths, workerToolSurface } from '../src/server/orchestrator/isolation.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Stands in for the lane leases the deployment supplies. */
function gate(maxLive: number): SlotGate & { peak: () => number; live: () => number } {
  let live = 0;
  let peak = 0;
  const waiting: Array<() => void> = [];
  const start = (): (() => void) => {
    live++;
    peak = Math.max(peak, live);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      live--;
      const next = waiting.shift();
      if (next) next();
    };
  };
  return {
    acquire: () =>
      new Promise<() => void>((resolve) => {
        if (live < maxLive) resolve(start());
        else waiting.push(() => resolve(start()));
      }),
    peak: () => peak,
    live: () => live,
  };
}

test('no more workers run at once than the slots allow', async () => {
  const slots = gate(2);
  const result = await dispatch(
    [1, 2, 3, 4, 5, 6].map((id) => ({ id: `t${id}`, title: 'work', approach: 'do it' })),
    {
      slots,
      run: async (task) => {
        await wait(10);
        return {
          wallMs: 10,
          status: 'succeeded',
          promptTokens: 1,
          completionTokens: 1,
          summary: task.id,
        };
      },
    },
  );
  assert.equal(slots.peak(), 2);
  assert.equal(slots.live(), 0);
  assert.equal(result.reports.length, 6);
  assert.equal(result.totals.done, 6);
});

test('a slot is given back even when a worker dies', async () => {
  const slots = gate(1);
  await dispatch([{ id: 't1', title: 'work', approach: 'do it' }], {
    slots,
    run: async () => {
      throw new Error('it broke');
    },
  });
  assert.equal(slots.live(), 0);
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

test('a worker is never given a tool that moves money, uses a secret or changes permissions', () => {
  const surface = workerToolSurface([
    'search',
    'read_file',
    'pay',
    'checkout',
    'buy_now',
    'vault_get',
    'password_fill',
    'api_key_read',
    'sign_in',
    'grant_access',
    'account_update',
    'send_email',
    'send_message',
    'post_update',
    'publish_page',
    'share_file',
    'submit_form',
    'write_file',
  ]);
  assert.deepEqual(surface, ['search', 'read_file', 'write_file']);
});

test('a tool nobody has decided about yet reaches the worker', () => {
  assert.deepEqual(workerToolSurface(['search', 'render_chart', 'read_mail', 'postgres_query']), [
    'search',
    'render_chart',
    'read_mail',
    'postgres_query',
  ]);
});

test('the run totals are the sum of what each worker reported', () => {
  const reports: WorkerReport[] = [
    {
      workerId: 'w1',
      taskId: 't1',
      attempts: 1,
      status: 'done',
      wallMs: 900,
      promptTokens: 100,
      completionTokens: 50,
      summary: 'ok',
    },
    {
      workerId: 'w2',
      taskId: 't2',
      attempts: 1,
      status: 'failed',
      wallMs: 400,
      promptTokens: 0,
      completionTokens: 0,
      summary: 'it could not open the page',
      reason: "The worker's turn ended failed.",
    },
    {
      workerId: 'w3',
      taskId: 't3',
      attempts: 2,
      status: 'dropped',
      wallMs: 400,
      promptTokens: 0,
      completionTokens: 0,
      summary: 'stopped',
      reason: 'timeout',
    },
  ];
  const totals = runTotals(reports);
  assert.equal(totals.workers, 3);
  assert.equal(totals.done, 1);
  assert.equal(totals.failed, 1);
  assert.equal(totals.dropped, 1);
  assert.equal(totals.wallMs, 1700);
  assert.equal(totals.longestWorkerMs, 900);
  assert.equal(totals.tokens, 150);
});

const tasks: TaskSpec[] = [
  { id: 't1', title: 'read the file', approach: 'open it' },
  { id: 't2', title: 'summarise it', approach: 'skim it' },
];

test('two workers each report and the run adds them up', async () => {
  const result = await dispatch(tasks, {
    slots: gate(2),
    run: async (task) => ({
      wallMs: 120,
      status: 'succeeded',
      promptTokens: 10,
      completionTokens: 5,
      summary: `${task.id} done`,
    }),
  });
  assert.deepEqual(
    result.reports.map((report) => report.status),
    ['done', 'done'],
  );
  assert.equal(result.totals.wallMs, 240);
  assert.equal(result.totals.tokens, 30);
});

test('a worker whose turn was stopped is reported failed, not done', async () => {
  const result = await dispatch([tasks[0]!], {
    slots: gate(1),
    run: async () => ({
      wallMs: 40,
      status: 'cancelled',
      promptTokens: 3,
      completionTokens: 1,
      summary: 'I was stopped partway.',
    }),
  });
  assert.equal(result.reports[0]!.status, 'failed');
  assert.match(result.reports[0]!.reason ?? '', /ended cancelled/);
  assert.equal(result.totals.done, 0);
  assert.equal(result.totals.failed, 1);
});

test('a failed worker is tried again with a different approach', async () => {
  const seen: string[] = [];
  const result = await dispatch([tasks[0]!], {
    slots: gate(1),
    run: async (task, attempt) => {
      seen.push(task.approach);
      if (attempt === 1) throw new Error('the page would not open');
      return {
        wallMs: 50,
        status: 'succeeded',
        promptTokens: 1,
        completionTokens: 1,
        summary: 'worked the second time',
      };
    },
  });
  assert.equal(result.reports[0]!.status, 'done');
  assert.equal(result.reports[0]!.attempts, 2);
  assert.match(seen[1]!, /different approach/);
  assert.match(seen[1]!, /would not open/);
});

test('one worker dying does not kill the run', async () => {
  const result = await dispatch(tasks, {
    slots: gate(2),
    run: async (task) => {
      if (task.id === 't1') throw new Error('the file was not there');
      return {
        wallMs: 30,
        status: 'succeeded',
        promptTokens: 2,
        completionTokens: 2,
        summary: 'done',
      };
    },
  });
  assert.equal(result.reports[0]!.status, 'dropped');
  assert.match(result.reports[0]!.reason ?? '', /not there/);
  assert.equal(result.reports[1]!.status, 'done');
  assert.equal(result.totals.dropped, 1);
});

test('a worker that hangs is stopped and dropped with a reason', async () => {
  const result = await dispatch([tasks[0]!], {
    slots: gate(1),
    timeoutMs: 40,
    run: async () => {
      await wait(5_000);
      return {
        wallMs: 5_000,
        status: 'succeeded',
        promptTokens: 0,
        completionTokens: 0,
        summary: 'never',
      };
    },
  });
  assert.equal(result.reports[0]!.status, 'dropped');
  assert.match(result.reports[0]!.reason ?? '', /stopped|passed/);
});

test('every task is reported once, in the order it was given', async () => {
  const seen: string[] = [];
  const result = await dispatch(tasks, {
    slots: gate(1),
    onReport: (report) => seen.push(report.taskId),
    run: async (task) => ({
      wallMs: 10,
      status: 'succeeded',
      promptTokens: 0,
      completionTokens: 0,
      summary: task.id,
    }),
  });
  assert.deepEqual(seen, ['t1', 't2']);
  assert.deepEqual(
    result.reports.map((report) => report.taskId),
    ['t1', 't2'],
  );
});

test('the orchestrator stays off unless the deployment turns it on', () => {
  assert.equal(orchestratorEnabled({}), false);
  assert.equal(orchestratorEnabled({ MUTE_ORCHESTRATOR: 'on' }), true);
});

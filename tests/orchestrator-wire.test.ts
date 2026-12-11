import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runOrchestrated } from '../src/server/orchestrator/wire.ts';

const tasks = [
  { id: 'one', title: 'First', approach: 'Do the first thing' },
  { id: 'two', title: 'Second', approach: 'Do the second thing' },
];

test('the orchestrator stays off unless the deployment turns it on', async () => {
  const runRoot = await mkdtemp(join(tmpdir(), 'nod-orch-off-'));
  await assert.rejects(
    () =>
      runOrchestrated({
        runId: 'run-off',
        tasks,
        runRoot,
        enqueue: async () => 'never',
        awaitTurn: async () => ({ promptTokens: 0, completionTokens: 0, text: '' }),
        env: {},
      }),
    /set NOD_ORCHESTRATOR=on/,
  );
});

test('a worker is a turn: it is enqueued with its own source id and its answer is the report', async (t) => {
  const runRoot = await mkdtemp(join(tmpdir(), 'nod-orch-wire-'));
  t.after(() => rm(runRoot, { recursive: true, force: true }));
  const enqueued: Array<{ task: string; attempt: number; sourceId: string }> = [];
  const result = await runOrchestrated({
    runId: 'run-1',
    tasks,
    runRoot,
    enqueue: async (task, attempt, sourceId) => {
      enqueued.push({ task: task.id, attempt, sourceId });
      return `turn-${task.id}`;
    },
    awaitTurn: async (turnId) => ({
      promptTokens: 100,
      completionTokens: 50,
      text: `${turnId} answered`,
    }),
    env: { NOD_ORCHESTRATOR: 'on' },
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
  const runRoot = await mkdtemp(join(tmpdir(), 'nod-orch-budget-'));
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
    enqueue: async (task) => {
      enqueued.push(task.id);
      return `turn-${task.id}`;
    },
    awaitTurn: async () => ({ promptTokens: 800, completionTokens: 400, text: 'spent it' }),
    env: { NOD_ORCHESTRATOR: 'on', NOD_ORCHESTRATOR_TOKENS: '1000' },
  });
  // Three workers hold the slots and each spends 1,200 of a 1,000-token ceiling, so the two that
  // Were waiting for a slot are refused before their turn is written.
  assert.equal(enqueued.length, 3, `enqueued ${enqueued.join(', ')}`);
  assert.equal(result.reports.filter((report) => report.status === 'dropped').length, 2);
});

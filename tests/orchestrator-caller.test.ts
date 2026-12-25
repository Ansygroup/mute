import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runGatedOrchestration } from '../src/server/orchestrator/caller.ts';
import type { Lanes } from '../src/server/lanes.ts';

/** A lane that always grants, so a test can watch what the run does with its slot. */
const freeLanes = {
  acquire: async () => ({ release: async () => {} }),
  tryAcquire: async () => undefined,
} as unknown as Lanes;

const task = { id: 'one', title: 'First', approach: 'Do the first thing' };

test('a wait that throws releases its reservation so the retry can reserve', async (t) => {
  const runRoot = await mkdtemp(join(tmpdir(), 'mute-orch-caller-'));
  t.after(() => rm(runRoot, { recursive: true, force: true }));
  const enqueued: string[] = [];
  // One call of ceiling for one task: if attempt 1's reservation leaked when its
  // wait threw, attempt 2 would be refused at the gate and the task dropped.
  const result = await runGatedOrchestration({
    runId: 'run-retry',
    tasks: [task],
    runRoot,
    lanes: freeLanes,
    env: { MUTE_ORCHESTRATOR: 'on' },
    ceilings: { dollars: 0, calls: 1, tokens: 9_000 },
    estimatePerWorker: { dollars: 0, calls: 1, tokens: 9_000 },
    evidenceOf: () => ['tests/orchestrator-caller.test.ts'],
    enqueue: async (_task, attempt) => {
      enqueued.push(`attempt-${attempt}`);
      return `turn-${attempt}`;
    },
    awaitTurn: async (turnId) => {
      if (turnId === 'turn-1') throw new Error('The turn did not finish in time.');
      return {
        status: 'succeeded',
        promptTokens: 100,
        completionTokens: 50,
        text: 'done, with evidence',
        // The reference it names is one the turn actually recorded, so it resolves.
        did: [
          {
            type: 'tool',
            summary: 'Ran the test',
            detail: 'node --test tests/orchestrator-caller.test.ts',
            outcome: 'passed',
            at: '2026-12-26T00:00:00.000Z',
          },
        ],
      };
    },
  });
  assert.deepEqual(enqueued, ['attempt-1', 'attempt-2']);
  assert.equal(result.reports[0]?.status, 'done');
  assert.equal(result.reports[0]?.attempts, 2);
  assert.deepEqual(result.spent, { dollars: 0, calls: 1, tokens: 150 });
  assert.deepEqual(result.unverified, []);
});

test('done without evidence is listed unverified; the report status is unchanged', async (t) => {
  const runRoot = await mkdtemp(join(tmpdir(), 'mute-orch-caller-'));
  t.after(() => rm(runRoot, { recursive: true, force: true }));
  const result = await runGatedOrchestration({
    runId: 'run-unverified',
    tasks: [task],
    runRoot,
    lanes: freeLanes,
    env: { MUTE_ORCHESTRATOR: 'on' },
    ceilings: { dollars: 0, calls: 1, tokens: 9_000 },
    estimatePerWorker: { dollars: 0, calls: 1, tokens: 9_000 },
    enqueue: async () => 'turn-1',
    awaitTurn: async () => ({
      status: 'succeeded',
      promptTokens: 100,
      completionTokens: 50,
      text: 'done, trust me',
    }),
  });
  // Consumers must check `unverified`: the dispatcher report alone says done.
  assert.equal(result.reports[0]?.status, 'done');
  assert.deepEqual(result.unverified, ['one']);
});

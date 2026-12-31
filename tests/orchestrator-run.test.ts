import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { orchestrate } from '../src/server/orchestrator/run.ts';

const slots = { acquire: async () => () => {} };

test('the orchestrator refuses to run and writes nothing while the flag is off', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-orch-off-'));
  let called = 0;
  await assert.rejects(
    orchestrate({
      tasks: [{ id: 'a', title: 'One', approach: 'Do it.' }],
      runRoot: root,
      slots,
      run: async () => {
        called++;
        return {
          wallMs: 1,
          status: 'succeeded',
          promptTokens: 1,
          completionTokens: 1,
          summary: 'done',
        };
      },
      env: {},
    }),
    /The orchestrator is off/,
  );
  assert.equal(called, 0, 'a worker ran with the flag off');
  assert.deepEqual(await readdir(root), [], 'the flag-off path wrote a file');
});

test('each worker leaves its result in a file under its own directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-orch-on-'));
  const run = await orchestrate({
    tasks: [
      { id: 'first', title: 'One', approach: 'Do it.' },
      { id: 'second', title: 'Two', approach: 'Do that.' },
    ],
    runRoot: root,
    slots,
    run: async (task) => ({
      wallMs: 5,
      status: 'succeeded',
      promptTokens: 10,
      completionTokens: 3,
      summary: `${task.title} finished.`,
    }),
    env: { MUTE_ORCHESTRATOR: 'on' },
  });
  assert.deepEqual(Object.keys(run.files).sort(), ['first', 'second']);
  assert.equal(await readFile(run.files.first!, 'utf8'), 'One finished.\n');
  assert.equal(run.totals.tokens, 26);
});

test('a worker that never succeeds is dropped with its reason in the file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-orch-drop-'));
  const run = await orchestrate({
    tasks: [{ id: 'broken', title: 'Broken', approach: 'Try.' }],
    runRoot: root,
    slots,
    maxAttempts: 2,
    run: async () => {
      throw new Error('the provider refused');
    },
    env: { MUTE_ORCHESTRATOR: 'on' },
  });
  assert.equal(run.reports[0]!.status, 'dropped');
  const body = await readFile(run.files.broken!, 'utf8');
  assert.match(body, /Why it stopped: the provider refused/);
});

test('a claim is written with the outcome it resolved against, a line away', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-orch-evidence-'));
  const run = await orchestrate({
    tasks: [{ id: 'tested', title: 'Tested', approach: 'Run the tests.' }],
    runRoot: root,
    slots,
    run: async () => ({
      wallMs: 5,
      status: 'succeeded',
      promptTokens: 1,
      completionTokens: 1,
      summary: 'All tests pass',
      evidence: {
        status: 'unverified',
        reason:
          'The worker cited npm test - exit 1 as evidence of done, and the record says it did not succeed.',
        resolved: [
          { reference: 'npm test', detail: 'npm test', outcome: 'exit 1', succeeded: false },
        ],
      },
    }),
    env: { MUTE_ORCHESTRATOR: 'on' },
  });
  const body = await readFile(run.files.tested!, 'utf8');
  // The sentence, then the outcome the gate checked, then why it was refused: never the claim alone.
  assert.equal(
    body,
    'All tests pass\n\nnpm test - exit 1\n\nWhy it is unverified: The worker cited npm test - exit 1 as evidence of done, and the record says it did not succeed.\n',
  );
});

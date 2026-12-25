import assert from 'node:assert/strict';
import test from 'node:test';
import {
  awaitTurnOutcome,
  evidenceFromReport,
  outcomeFromRow,
  parseRunRequest,
} from '../src/server/orchestrator/route-core.ts';

const task = (id: string) => ({ id, title: `Task ${id}`, approach: 'Do it and report.' });

test('a run is capped at three tasks and names each task once', () => {
  assert.equal(parseRunRequest({ tasks: [task('a'), task('b'), task('c')] }).tasks.length, 3);
  assert.throws(
    () => parseRunRequest({ tasks: [task('a'), task('b'), task('c'), task('d')] }),
    /capped at 3 tasks/,
  );
  assert.throws(() => parseRunRequest({ tasks: [task('a'), task('a')] }), /named twice/);
  assert.throws(() => parseRunRequest({ tasks: [] }), /at least one task/);
  assert.equal(parseRunRequest({ tasks: [task('a')] }).dollarsCeiling, 0);
});

test('evidence is what the worker wrote, never invented', () => {
  assert.deepEqual(evidenceFromReport('Done.\nEvidence: tests/x.test.ts passed\n'), [
    'tests/x.test.ts passed',
  ]);
  assert.deepEqual(evidenceFromReport('Done, trust me.'), []);
});

test('a turn with no reported usage is unmeasured, not free', () => {
  const unknown = outcomeFromRow({
    status: 'succeeded',
    prompt_tokens: null,
    completion_tokens: null,
    text: 'answered',
  });
  assert.equal(unknown.unmeasured, true);
  const measured = outcomeFromRow({
    status: 'succeeded',
    prompt_tokens: 120,
    completion_tokens: 30,
    text: 'answered',
  });
  assert.equal(measured.unmeasured, undefined);
  assert.equal(measured.promptTokens + measured.completionTokens, 150);
});

test('awaiting a worker reads only the owner row it was given', async () => {
  const seen: Array<[string, string]> = [];
  const outcome = await awaitTurnOutcome(
    async (turnId, ownerId) => {
      seen.push([turnId, ownerId]);
      return { status: 'succeeded', prompt_tokens: 10, completion_tokens: 5, text: 'ok' };
    },
    'turn-1',
    'owner-1',
    new AbortController().signal,
  );
  assert.deepEqual(seen, [['turn-1', 'owner-1']]);
  assert.equal(outcome.text, 'ok');
  await assert.rejects(
    () =>
      awaitTurnOutcome(async () => undefined, 'turn-2', 'owner-1', new AbortController().signal),
    /No turn turn-2 to read for this owner/,
  );
});

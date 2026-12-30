import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import { firstInstruction } from '../src/runtime/prompt.ts';

/*
 * Two failures, two turns, and the request has to name the one that just happened.
 *
 * The state file is the folder's view of where the work got to, written at the last transition, and
 * it can carry a failure from an earlier turn. The turn's own row carries the failure that stopped
 * the turn that just ran. The request used to drop the newer error whenever the older reason was
 * present, whatever order the two happened in, so a reader looking at a fresh failure was shown an
 * old one. The row wins; the folder's reason is history, labelled with the turn it belongs to.
 */

const olderFailure = {
  verdict: 'failed' as const,
  task: 'task-1',
  turn: '11111111-2222-3333-4444-555555555555',
  written: '2026-12-26T09:00:00.000Z',
  build: '0.9.4',
  step: '1 of 3',
  reason: 'the first turn ran out of context',
  next: null,
};

const freshTurn = '99999999-8888-7777-6666-555555555555';

function context(overrides: Record<string, unknown> = {}): RuntimeContext {
  return {
    history: [],
    attachments: [],
    prompt: 'Carry on.',
    ...overrides,
  } as unknown as RuntimeContext;
}

function request(overrides: Record<string, unknown> = {}) {
  return firstInstruction(context(overrides), false, new Set());
}

test('the current turn failure wins over a failed state from an earlier turn', () => {
  const text = request({
    previousFailure: 'The model request failed: the provider refused the second turn.',
    previousFailureTurn: freshTurn,
    taskContext: { state: { ...olderFailure, stale: null } },
  });
  assert.match(text, /"previousFailure":/);
  assert.match(
    text,
    /turn 99999999: The model request failed: the provider refused the second turn/,
  );
  // The older one is still there, as history, named with the turn it came from.
  assert.match(text, /"earlierTurnFailure":/);
  assert.match(text, /an earlier turn failed: the first turn ran out of context \(turn 11111111\)/);
  // The fresh error is named once, by the block that carries the failure, and not again as history.
  assert.equal(text.split('refused the second turn').length - 1, 1);
});

test('the older reason never reads like the failure that just happened', () => {
  const text = request({
    previousFailure: 'The provider refused the second turn.',
    previousFailureTurn: freshTurn,
    taskContext: { state: { ...olderFailure, stale: null } },
  });
  assert.match(text, /an earlier turn failed: the first turn ran out of context \(turn 11111111\)/);
  assert.match(text, /turn 99999999: The provider refused the second turn\./);
  // The reason also stands in the task state line, which is the folder's own view of where the work
  // got to; what may not happen is the history line reading like the failure that just happened.
  assert.doesNotMatch(text, /an earlier turn failed: The provider refused the second turn/);
});

test('the same failure is sent once, not twice', () => {
  const text = request({
    previousFailure: 'The model request failed: out of context.',
    previousFailureTurn: olderFailure.turn,
    taskContext: { state: { ...olderFailure, stale: null } },
  });
  assert.match(text, /turn 11111111: The model request failed: out of context\./);
  assert.doesNotMatch(text, /earlierTurnFailure/);
});

test('an interrupted state is a failure too', () => {
  const text = request({
    previousFailure: 'The provider refused the second turn.',
    previousFailureTurn: freshTurn,
    taskContext: { state: { ...olderFailure, verdict: 'interrupted', stale: null } },
  });
  assert.match(text, /an earlier turn failed: the first turn ran out of context \(turn 11111111\)/);
});

test('with no row failure the folder is the only record, so it is sent as the failure', () => {
  const text = request({ taskContext: { state: { ...olderFailure, stale: null } } });
  assert.match(text, /turn 11111111: the first turn ran out of context/);
  assert.doesNotMatch(text, /earlierTurnFailure/);
});

test('the task state line names its turn too', () => {
  // Every appearance of a reason names the turn it belongs to: one unlabelled copy is enough for a
  // reader to take an older reason for the failure that just happened, which is the whole defect.
  const text = request({ taskContext: { state: { ...olderFailure, stale: null } } });
  assert.match(text, /task state: verdict failed, turn 11111111/);
});

test('the folder keeps the older reason, because demoted is not deleted', () => {
  // Nothing in the request may be the only place a failure survives: the state the request was built
  // from still holds it, untouched, after the request has demoted it to history.
  const state = { ...olderFailure, stale: null };
  request({
    previousFailure: 'The provider refused the second turn.',
    previousFailureTurn: freshTurn,
    taskContext: { state },
  });
  assert.equal(state.reason, 'the first turn ran out of context');
  assert.equal(state.verdict, 'failed');
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { approvalAnswerTarget } from '../src/shared/approval-answer.ts';

// A card raised by background work has no turn, and answering it used to match nothing at all.
// The yes has to start work of its own, and it must not start it inside the owner's chat session.

test('a card raised without a turn starts a background turn of its own', () => {
  assert.deepEqual(
    approvalAnswerTarget({ turnId: null, turnBackground: null, turnSessionId: null }),
    { source: 'resume', background: true, sessionId: null, parentTurnId: null },
  );
});

test('a card raised inside a turn resumes that turn in its own session', () => {
  assert.deepEqual(
    approvalAnswerTarget({
      turnId: 'turn-1',
      turnBackground: true,
      turnSessionId: 'session-1',
    }),
    { source: 'resume', background: true, sessionId: 'session-1', parentTurnId: 'turn-1' },
  );
  assert.deepEqual(
    approvalAnswerTarget({
      turnId: 'turn-2',
      turnBackground: false,
      turnSessionId: 'session-2',
    }),
    { source: 'resume', background: false, sessionId: 'session-2', parentTurnId: 'turn-2' },
  );
});

test('no answer path invents a turn source', () => {
  assert.equal(
    approvalAnswerTarget({ turnId: null, turnBackground: null, turnSessionId: null }).source,
    'resume',
  );
  const target = approvalAnswerTarget({
    turnId: 'turn-3',
    turnBackground: null,
    turnSessionId: 'session-3',
  });
  assert.equal(target.source, 'resume');
  assert.equal(target.background, false);
});

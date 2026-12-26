import assert from 'node:assert/strict';
import test from 'node:test';

import { decideToolCall } from '../src/shared/autonomy.ts';

/*
 * pay and sign_in are the tools marked never: they spend money and they enter an account, and
 * neither is something a turn runs with nobody in the room. Measured 2026-12-26: a scheduled turn
 * reached pay past decideToolCall with no card and was stopped only by pay's own argument check,
 * so the never class did not hold for scheduled work.
 *
 * These four cases pin the class where it was missing and pin the two kinds that must not move.
 * The assertion is on the gate's own sentence, because a call that fails later for its own
 * reasons - a missing argument, a tool that is switched off - is not evidence the gate refused it.
 */
const sentence = /needs the owner present and will not run unattended/;

for (const tool of ['pay', 'sign_in']) {
  test(`a scheduled turn is refused ${tool} by the gate, not by the tool`, () => {
    const decision = decideToolCall({
      tool,
      turnKind: 'owner-scheduled',
      target: 'https://example.test/pay',
    });
    assert.equal(decision.allow, false);
    assert.match(decision.allow === false ? decision.reason : '', sentence);
  });
}

test('the owner sitting in front of the turn still pays', () => {
  assert.deepEqual(
    decideToolCall({ tool: 'pay', turnKind: 'interactive', target: 'https://example.test/pay' }),
    { allow: true },
  );
});

test('an initiative turn refuses pay the way it already did', () => {
  const decision = decideToolCall({
    tool: 'pay',
    turnKind: 'initiative',
    target: 'https://example.test/pay',
  });
  assert.equal(decision.allow, false);
  assert.match(
    decision.allow === false ? decision.reason : '',
    /is never run by an initiative turn, approval or not/,
  );
});

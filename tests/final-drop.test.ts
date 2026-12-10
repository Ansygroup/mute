import assert from 'node:assert/strict';
import test from 'node:test';
import { logDroppedFinal } from '../src/shared/final-drop.ts';

test('a final that arrives after the turn stopped is recorded, and not delivered', () => {
  const lines: string[] = [];
  const line = logDroppedFinal(
    { turnId: 'turn-1', stopped: true, speaks: true, text: 'Studio planning is on the calendar.' },
    (entry) => lines.push(entry),
  );
  assert.equal(lines.length, 1);
  assert.equal(line, lines[0]);
  assert.equal(lines[0], 'final dropped: turn=turn-1 reason=stopped chars=35');
});

test('a final dropped because the turn does not speak says so', () => {
  const lines: string[] = [];
  logDroppedFinal({ turnId: 'turn-2', stopped: false, speaks: false, text: 'Quiet.' }, (entry) =>
    lines.push(entry),
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0], 'final dropped: turn=turn-2 reason=silent chars=6');
});

test('an ordinary cancellation with no text writes nothing', () => {
  const lines: string[] = [];
  assert.equal(
    logDroppedFinal({ turnId: 'turn-3', stopped: true, speaks: true, text: '   ' }, (entry) =>
      lines.push(entry),
    ),
    undefined,
  );
  assert.deepEqual(lines, []);
});

test('a secret in the dropped reply never reaches the log', () => {
  const lines: string[] = [];
  const secret = 'sk-live-4Q7x-SECRET-9f2b';
  logDroppedFinal(
    { turnId: 'turn-4', stopped: true, speaks: true, text: `Here it is: ${secret} and the rest.` },
    (entry) => lines.push(entry),
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0], 'final dropped: turn=turn-4 reason=stopped chars=50');
  assert.doesNotMatch(lines[0]!, /sk-live/);
  assert.doesNotMatch(lines[0]!, /SECRET/);
  assert.doesNotMatch(lines[0]!, /9f2b/);
  assert.doesNotMatch(lines[0]!, /Here it is/);
});

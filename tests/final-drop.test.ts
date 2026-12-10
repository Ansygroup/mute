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
  assert.match(
    lines[0]!,
    /^final dropped: turn=turn-1 reason=stopped chars=35 text=Studio planning is on the calendar\.$/,
  );
});

test('a final dropped because the turn does not speak says so', () => {
  const lines: string[] = [];
  logDroppedFinal({ turnId: 'turn-2', stopped: false, speaks: false, text: 'Quiet.' }, (entry) =>
    lines.push(entry),
  );
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /reason=silent/);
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

test('the recorded text is cut to eighty characters', () => {
  const lines: string[] = [];
  const long = 'a'.repeat(200);
  logDroppedFinal({ turnId: 'turn-4', stopped: true, speaks: true, text: long }, (entry) =>
    lines.push(entry),
  );
  assert.match(lines[0]!, /chars=200 text=a{80}$/);
});

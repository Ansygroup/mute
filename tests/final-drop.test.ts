import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deliversDroppedFinal,
  droppedFinalEvent,
  logDroppedFinalAtWriter,
  recordsSilentRun,
} from '../src/shared/final-drop.ts';

const answer = 'The three invoices this week came to 4,180 EGP; the largest was the host.';

test('an answer a scheduled run wrote but never sent is delivered', () => {
  assert.equal(
    deliversDroppedFinal({
      status: 'succeeded',
      droppedFinal: answer,
      ownerScheduled: true,
      delivered: false,
    }),
    answer,
  );
});

test('work nobody asked for keeps its silence', () => {
  assert.equal(
    deliversDroppedFinal({
      status: 'succeeded',
      droppedFinal: answer,
      ownerScheduled: false,
      delivered: false,
    }),
    undefined,
  );
});

test('a run that already delivered is not made to speak twice', () => {
  assert.equal(
    deliversDroppedFinal({
      status: 'succeeded',
      droppedFinal: answer,
      ownerScheduled: true,
      delivered: true,
    }),
    undefined,
  );
});

test('a failed turn is left to the failure path', () => {
  assert.equal(
    deliversDroppedFinal({
      status: 'failed',
      droppedFinal: answer,
      ownerScheduled: true,
      delivered: false,
    }),
    undefined,
  );
});

test('an empty or blank answer is not a message', () => {
  for (const droppedFinal of [undefined, '', '   \n  '])
    assert.equal(
      deliversDroppedFinal({
        status: 'succeeded',
        ...(droppedFinal === undefined ? {} : { droppedFinal }),
        ownerScheduled: true,
        delivered: false,
      }),
      undefined,
    );
});

test('a background run that delivered nothing and declared nothing is recorded', () => {
  assert.equal(
    recordsSilentRun({ background: true, declaredSilent: false, delivered: false, dropped: false }),
    true,
  );
});

test('a run that delivered, declared silence or delivered a dropped answer is not', () => {
  for (const input of [
    { background: true, declaredSilent: false, delivered: true, dropped: false },
    { background: true, declaredSilent: true, delivered: false, dropped: false },
    { background: true, declaredSilent: false, delivered: false, dropped: true },
    { background: false, declaredSilent: false, delivered: false, dropped: false },
  ])
    assert.equal(recordsSilentRun(input), false);
});

test('a stopped turn records the drop it cannot show, and carries none of the words', () => {
  /*
   * The words are rightly dropped - the owner was asked something or stopped the turn himself - but
   * a drop carried only by a log line is a drop nobody can count. The event says how much went and
   * never what it said.
   */
  const line = droppedFinalEvent(42);
  assert.match(line ?? '', /because the turn stopped/);
  assert.match(line ?? '', /\(42 characters\)/);
  assert.equal(droppedFinalEvent(0), undefined);
  assert.equal(droppedFinalEvent(Number.NaN), undefined);
});

test('the writer logs what the result carried, and never the words', () => {
  const lines: string[] = [];
  const infos: string[] = [];
  const line = logDroppedFinalAtWriter(
    { turnId: 'turn-1', status: 'cancelled', stoppedChars: 42 },
    (written) => lines.push(written),
    (written) => infos.push(written),
  );
  assert.equal(lines.length, 1);
  assert.equal(infos.length, 0);
  assert.match(line, /turn=turn-1/);
  assert.match(line, /status=cancelled/);
  assert.match(line, /carried=42/);
  assert.equal(line.includes('invoice'), false);
  assert.equal(line.includes('EGP'), false);
});

test('a turn that dropped nothing keeps its trace, without claiming a drop', () => {
  /*
   * Nearly every turn carries no dropped final. A line that says `drop` on those turns claims an
   * event that cannot have happened, and a reader learns to skip the word on the one turn where it
   * is true. The writer still says it ran, below warn, and never uses `drop` there.
   */
  const warns: string[] = [];
  const infos: string[] = [];
  const line = logDroppedFinalAtWriter(
    { turnId: 'turn-2', status: 'cancelled' },
    (written) => warns.push(written),
    (written) => infos.push(written),
  );
  assert.equal(warns.length, 0);
  assert.equal(infos.length, 1);
  assert.match(line, /turn=turn-2/);
  assert.match(line, /carried=0/);
  assert.equal(/drop/i.test(line), false);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { gateClosed, gateDefaults, gateRun, gateStep } from '../src/frame/gate.ts';

const frame = (speech: boolean, ms = 32) => ({ speech, ms });
const frames = (count: number, speech: boolean, ms = 32) =>
  Array.from({ length: count }, () => frame(speech, ms));

test('a turn opens on continuous speech and on nothing shorter', () => {
  // 96 ms of speech at the default: three 32 ms frames.
  assert.deepEqual(gateRun([frame(true), frame(true)]), []);
  assert.deepEqual(gateRun(frames(3, true)), [{ at: 96, event: 'open' }]);
  // Noise that never reaches the threshold is not a turn, however long it lasts.
  assert.deepEqual(gateRun(frames(200, false)), []);
});

test('one loud frame does not open a turn', () => {
  const noisy = [frame(true), frame(false), frame(true), frame(false), frame(true), frame(false)];
  assert.deepEqual(gateRun(noisy), []);
});

test('a pause does not end a turn: "no, no, wait" is one turn', () => {
  // Speech, then a 320 ms pause (under the 400 ms close), then speech again, then silence.
  const timeline = [
    ...frames(10, true),
    ...frames(10, false),
    ...frames(10, true),
    ...frames(20, false),
  ];
  assert.deepEqual(gateRun(timeline), [
    { at: 96, event: 'open' },
    { at: 1376, event: 'close' },
  ]);
});

test('silence faster than the close threshold never closes the turn, however often it comes', () => {
  // Ten rounds of 160 ms of speech and 288 ms of silence: alternating faster than 400 ms.
  const timeline = [...frames(5, true), ...frames(9, false)];
  const alternating = Array.from({ length: 10 }, () => timeline).flat();
  const events = gateRun([...alternating, ...frames(20, false)]);
  assert.equal(events.filter((event) => event.event === 'open').length, 1);
  assert.equal(events.filter((event) => event.event === 'close').length, 1);
});

test('the close threshold is measured from the last speech, not from the first silence', () => {
  const timeline = [
    ...frames(5, true),
    ...frames(12, false),
    ...frames(5, true),
    ...frames(20, false),
  ];
  const events = gateRun(timeline);
  assert.deepEqual(events, [
    { at: 96, event: 'open' },
    { at: 1120, event: 'close' },
  ]);
});

test('a reply is cut by speech, not by a cough', () => {
  // A cough: one loud frame in the middle of a reply.
  const cough = [frame(true), frame(false), frame(false), frame(false), frame(false)];
  assert.deepEqual(gateRun(cough, gateDefaults, { replyPlayingUntilMs: 1000 }), []);
  // The person: 300 ms of speech while the reply plays.
  const speech = frames(10, true);
  assert.deepEqual(gateRun(speech, gateDefaults, { replyPlayingUntilMs: 5000 }), [
    { at: 320, event: 'bargeIn' },
  ]);
});

test('the gate reports the state it is in, so a caller can draw it', () => {
  const opened = gateStep(gateClosed, frame(true), { ...gateDefaults, startSpeechMs: 32 });
  assert.deepEqual(opened, { state: { open: true, run: 0 }, event: 'open' });
  const closing = gateStep(opened.state, frame(false), { ...gateDefaults, endSilenceMs: 32 });
  assert.deepEqual(closing, { state: gateClosed, event: 'close' });
});

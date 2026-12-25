/* The listening path's pure parts: the resampler, the WAV a turn becomes, and the audio a
   turn keeps. No microphone, no model, no browser: what is tested here is the arithmetic
   that decides whether a sentence arrives whole. */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createTurnTaker,
  listenDefaults,
  listenFrameMs,
  pcm16,
  resampleTo16k,
  wavBytes,
} from '../src/frame/listen';

test('a 32 ms frame is what the detector is fed', () => {
  assert.equal(listenFrameMs, 32);
  assert.equal(listenDefaults.frameSamples, 512);
});

test('48 kHz from the browser becomes 16 kHz of the same sound', () => {
  // A 1 kHz tone at 48 kHz, resampled: 48 000 samples in, 16 000 out, and the tone survives.
  const input = new Float32Array(4_800);
  for (let index = 0; index < input.length; index += 1)
    input[index] = Math.sin((2 * Math.PI * 1_000 * index) / 48_000);
  const out = resampleTo16k(input, 48_000);
  assert.equal(out.length, 1_600);
  const peak = out.reduce((high, value) => Math.max(high, Math.abs(value)), 0);
  assert.ok(peak > 0.9, `peak ${peak}`);
});

test('audio already at 16 kHz is passed through untouched', () => {
  const input = new Float32Array([0.1, -0.2, 0.3]);
  assert.equal(resampleTo16k(input, 16_000), input);
});

test('samples outside the range are clipped, not wrapped', () => {
  const pcm = pcm16(new Float32Array([2, -2, 0.5]));
  assert.equal(pcm[0], 32767);
  assert.equal(pcm[1], -32768);
  assert.equal(pcm[2], 16384);
});

test('a turn is a WAV every recogniser in this build already reads', () => {
  const bytes = wavBytes(new Float32Array(1_600));
  const view = new DataView(bytes.buffer);
  const label = (offset: number, length: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));
  assert.equal(label(0, 4), 'RIFF');
  assert.equal(label(8, 4), 'WAVE');
  assert.equal(label(36, 4), 'data');
  assert.equal(view.getUint32(24, true), 16_000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(40, true), 3_200);
  assert.equal(bytes.length, 44 + 3_200);
});

test('the gate opening 96 ms into speech keeps the audio before it', () => {
  const take = createTurnTaker({ prerollMs: 480, maxTurnMs: 60_000 });
  const frame = (value: number) => new Float32Array(listenDefaults.frameSamples).fill(value);
  // 480 ms of silence, then the gate opens on its third speech frame: the turn must start
  // at the beginning of the preroll, so the first syllable is not lost.
  for (let index = 0; index < 15; index += 1) take(frame(0), null);
  take(frame(1), null);
  take(frame(1), null);
  const opened = take(frame(1), 'open');
  assert.equal(opened.turn, undefined);
  const closed = take(frame(0), 'close');
  assert.ok(closed.turn, 'a close finishes the turn');
  // 480 ms of audio before the gate opened (15 frames, the oldest two dropped by the cap),
  // the frame that opened it, and the frame that closed it: 17 frames, and the turn starts
  // in silence rather than on the syllable that tripped the gate.
  assert.equal(closed.turn!.length, listenDefaults.frameSamples * 17);
  assert.equal(closed.turn![0], 0);
  assert.equal(closed.turn![listenDefaults.frameSamples * 13], 1);
});

test('a turn is capped, so an open microphone is not a tape', () => {
  const take = createTurnTaker({ prerollMs: 0, maxTurnMs: 100 });
  const frame = new Float32Array(listenDefaults.frameSamples).fill(1);
  take(frame, 'open');
  let finished: Float32Array | undefined;
  for (let index = 0; index < 10 && !finished; index += 1) finished = take(frame, null).turn;
  assert.ok(finished, 'the turn ends on its own at the cap');
  // 100 ms at 16 kHz, rounded up to whole frames.
  assert.ok(finished!.length >= 1_600 && finished!.length <= 1_600 + listenDefaults.frameSamples);
});

test('two turns in a row are two WAVs, and the second does not carry the first', () => {
  const take = createTurnTaker({ prerollMs: 0 });
  const loud = new Float32Array(listenDefaults.frameSamples).fill(1);
  const quiet = new Float32Array(listenDefaults.frameSamples).fill(0);
  take(loud, 'open');
  const first = take(quiet, 'close').turn;
  take(quiet, null);
  take(loud, 'open');
  const second = take(quiet, 'close').turn;
  assert.ok(first && second);
  assert.equal(first!.length, listenDefaults.frameSamples * 2);
  assert.equal(second!.length, listenDefaults.frameSamples * 2);
  assert.equal(second![0], 1);
});

test('speech over a reply cuts it and starts the next turn with that speech', () => {
  const take = createTurnTaker({ prerollMs: 0 });
  const speech = new Float32Array(listenDefaults.frameSamples).fill(1);
  const cut = take(speech, 'bargeIn');
  assert.equal(cut.bargeIn, true);
  assert.equal(cut.turn, undefined);
  // The words that interrupted are the start of the turn that follows, not a lost fragment.
  const closed = take(new Float32Array(listenDefaults.frameSamples), 'close');
  assert.ok(closed.turn);
  assert.equal(closed.turn![0], 1);
});

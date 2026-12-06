// Silence at the ends of a note is not speech.
// A note longer than the window the model reads must not lose its tail.

import assert from 'node:assert/strict';
import test from 'node:test';
import { speechChunks, trimSilence } from '../src/shared/voice-audio.ts';

const RATE = 16_000;

function tone(seconds: number, amplitude: number): Float32Array {
  const samples = new Float32Array(Math.round(RATE * seconds));
  for (let index = 0; index < samples.length; index += 1)
    samples[index] = amplitude * Math.sin((2 * Math.PI * 220 * index) / RATE);
  return samples;
}

function joined(...parts: Float32Array[]): Float32Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const all = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
}

test('a clip with no speech above the gate is not worth recognizing', () => {
  assert.equal(trimSilence(new Float32Array(0), RATE).heard, false);
  assert.equal(trimSilence(tone(2, 0.001), RATE).heard, false);
  assert.equal(trimSilence(tone(0.1, 0.4), RATE).heard, false);
});

test('silence at both ends is dropped and a little is kept around the speech', () => {
  const speech = tone(1, 0.3);
  const trimmed = trimSilence(joined(tone(1, 0.001), speech, tone(1, 0.001)), RATE);
  assert.equal(trimmed.heard, true);
  const expected = speech.length + 2 * Math.round((RATE * 100) / 1000);
  assert.equal(trimmed.samples.length, expected);
});

test('a note shorter than the window is one chunk, unchanged', () => {
  const samples = tone(2, 0.3);
  const chunks = speechChunks(samples);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0]!.length, samples.length);
  assert.deepEqual(speechChunks(new Float32Array(0)), []);
});

test('a long note is split into overlapping windows that reach the end', () => {
  const samples = tone(75, 0.3);
  const chunks = speechChunks(samples);
  assert.equal(chunks.length, 3);
  for (const chunk of chunks) assert.ok(chunk.length <= RATE * 30);
  assert.equal(chunks.at(-1)!.length + (chunks.length - 1) * RATE * 29, samples.length);
});

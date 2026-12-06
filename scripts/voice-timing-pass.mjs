#!/usr/bin/env node
/**
 * One real pass of the live translator path on a runner: the local voice, timed through the
 * same file sink the app uses, on the ten Arabic sample lines. The local translation model
 * is tried first, and skipped when this tree cannot run it (see stubs/empty-onnx-runtime).
 * No key, no network beyond the model downloads, and nothing of the owner's words.
 */
import { readFileSync } from 'node:fs';
import { createVoiceLogFile, withSpeechTiming } from '../src/server/voice-timing.ts';
import { createLocalVoice } from '../src/providers/local-tts/index.ts';

const root = process.env.NOD_DATA_ROOT ?? '/tmp/voice-timing';
const log = createVoiceLogFile(`${root}/logs`);

const sample = JSON.parse(
  readFileSync(new URL('./translator-bench.sample.json', import.meta.url), 'utf8'),
);
const arabic = sample.filter((line) => line.from === 'ar');

const localVoice = createLocalVoice();
const voice = withSpeechTiming(localVoice, log);
let speaking = false;
try {
  await localVoice.prepare();
  speaking = true;
  console.log('voice ready');
} catch (error) {
  console.log(`voice unavailable: ${String(error?.message ?? error)}`);
}

for (const row of arabic) {
  if (!speaking) break;
  try {
    const audio = await voice.synthesize(row.text);
    console.log(`${row.id}\t${audio.bytes.length} bytes\t${row.text}`);
  } catch (error) {
    console.log(`${row.id} tts failed: ${String(error?.message ?? error)}`);
  }
}

console.log('== voice-timing.jsonl');
console.log(readFileSync(`${root}/logs/voice-timing.jsonl`, 'utf8'));

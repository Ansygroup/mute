// Install smoke test for the local Arabic voice.
//
// Downloads the two models if they are not on disk, verifies their checksums,
// Speaks one real reply sentence by sentence, and reports the first-sound time
// And the audio it made. A failure here is a failed install, not a warning: the
// Script exits non-zero and names what broke, because a voice that cannot speak
// Must never quietly hand the reply to a paid provider.
//
// Usage: tsx scripts/local-voice-check.ts [--dir <model directory>] [--text "<Arabic text>"]

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEngine, speechChunks } from '../src/providers/local-tts/engine.ts';
import { modelDirectory, MODEL_BYTES } from '../src/providers/local-tts/models.ts';

const args = process.argv.slice(2);
const flag = (name: string, fallback?: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? fallback) : fallback;
};
const directory = flag('dir') ?? modelDirectory();
const text =
  flag('text') ??
  'تم إرسال التقرير إلى الفريق. وسأجهز لك ملخصًا قصيرًا عن الاجتماع، ثم أرسل التفاصيل في رسالة منفصلة.';

const started = performance.now();
const engine = await loadEngine({
  directory,
  onProgress: (progress) => {
    if (progress === 1)
      console.error(`models ready in ${Math.round(performance.now() - started)} ms`);
  },
});
const loaded = performance.now() - started;

let first = 0;
let samples = 0;
const chunks: { text: string; ms: number }[] = [];
for await (const chunk of engine.stream(text)) {
  if (!first) first = chunk.elapsedMs;
  samples += (chunk.wav.length - 44) / 2;
  chunks.push({ text: chunk.text, ms: chunk.elapsedMs });
  writeFileSync(join(directory, `chunk-${chunks.length}.wav`), chunk.wav);
}
const whole = await engine.synthesize(text);
writeFileSync(join(directory, 'reply.wav'), whole);
await engine.close();

const seconds = samples / engine.meta.sample_rate;
const result = {
  modelBytes: MODEL_BYTES,
  loadMs: Math.round(loaded),
  sampleRate: engine.meta.sample_rate,
  audioSeconds: Math.round(seconds * 100) / 100,
  firstChunkMs: Math.round(first),
  chunks: chunks.map((chunk) => ({ text: chunk.text, atMs: chunk.ms })),
  realTimeFactor: Math.round((seconds / (chunks[chunks.length - 1]?.ms ?? 1)) * 1000) / 1000,
  files: [join(directory, 'reply.wav')],
};
console.log(JSON.stringify(result, null, 2));
if (!samples) {
  console.error('the voice produced no audio');
  process.exit(1);
}

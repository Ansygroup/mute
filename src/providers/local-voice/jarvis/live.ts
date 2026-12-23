// Live text: the words appear while he is still talking.
//
// Measures when the first partial appears (in audio time from the start of speech), how
// Often it refreshes, and how much decoding is left when the turn closes.
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { Tts } from './tts.ts';
import { WorkerStt } from './stt-worker-client.ts';
import { runFrames } from './loop.ts';
import { FileMic, RealtimeMic } from './mic.ts';
import { readWav, writeWav, silence, concat } from './wav.ts';

const root =
  process.argv.find((item) => item.startsWith('--root='))?.split('=')[1] ?? process.cwd();
const whisperDir = join(root, 'models/sherpa-onnx-whisper-tiny');
const worker = new WorkerStt({
  encoder: join(whisperDir, 'tiny-encoder.int8.onnx'),
  decoder: join(whisperDir, 'tiny-decoder.int8.onnx'),
  tokens: join(whisperDir, 'tiny-tokens.txt'),
  language: 'en',
});
await new Promise((resolve) => setTimeout(resolve, 3000));
const tts = await Tts.create(join(root, 'models/mute-tts'));
await tts.warm();

const meta = JSON.parse(readFileSync(join(root, 'real/meta.json'), 'utf8')) as {
  id: string;
  text: string;
  path: string;
}[];

for (const clip of meta) {
  const wave = readWav(clip.path);
  const updates: { atMs: number; text: string }[] = [];
  const started = performance.now();
  const streamFile = join('/tmp', `${clip.id}-paced.wav`);
  writeWav(streamFile, concat([silence(400, 16000), wave.samples, silence(1200, 16000)]), 16000);
  const run = await runFrames(new RealtimeMic(new FileMic(streamFile)).frames(), {
    vadPath: join(root, 'models/silero_vad.onnx'),
    stt: worker,
    tts,
    endSilenceMs: 400,
    longEndSilenceMs: 800,
    speculativeSilenceMs: 120,
    wakeRequired: false,
    onPartial: (text, atMs) => updates.push({ atMs, text }),
    reply: async function* () {
      yield 'OK.';
    },
  });
  const turn = run.turns[0];
  console.log(
    JSON.stringify({
      id: clip.id,
      seconds: Math.round((wave.samples.length / 16000) * 10) / 10,
      partials: turn?.partials ?? 0,
      firstPartialMs: turn?.firstPartialMs ?? null,
      finalizeMs: turn?.finalizeMs ?? null,
      transcript: turn?.transcript,
      firstThree: updates.slice(0, 3),
      last: updates.at(-1)?.text,
      wallMs: Math.round(performance.now() - started),
    }),
  );
}
await worker.close();

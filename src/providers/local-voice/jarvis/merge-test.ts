// A breath longer than the window but shorter than the time to first audio: the reply
// Is dropped and the two halves become one turn.
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { Tts } from './tts.ts';
import { WorkerStt } from './stt-worker-client.ts';
import { runLoop } from './loop.ts';
import { readWav, resample, silence, concat } from './wav.ts';

const root =
  process.argv.find((item) => item.startsWith('--root='))?.split('=')[1] ?? process.cwd();
const tts = await Tts.create(join(root, 'models/mute-tts'));
await tts.warm();
const whisperDir = join(root, 'models/sherpa-onnx-whisper-tiny');
const worker = new WorkerStt({
  encoder: join(whisperDir, 'tiny-encoder.int8.onnx'),
  decoder: join(whisperDir, 'tiny-decoder.int8.onnx'),
  tokens: join(whisperDir, 'tiny-tokens.txt'),
  language: 'ar',
});
await new Promise((resolve) => setTimeout(resolve, 3000));

async function say(text: string): Promise<Float32Array> {
  const wav = await tts.wav(text);
  const file = `/tmp/merge-${Math.random().toString(36).slice(2)}.wav`;
  writeFileSync(file, wav);
  const wave = readWav(file);
  return resample(wave.samples, wave.sampleRate, 16000);
}

const first = await say('يا ميوت، إيه الأخبار');
const second = await say('النهاردة؟');

for (const breathMs of [250, 500, 900]) {
  const stream = concat([
    silence(500, 16000),
    first,
    silence(breathMs, 16000),
    second,
    silence(1400, 16000),
  ]);
  const run = await runLoop(stream, {
    vadPath: join(root, 'models/silero_vad.onnx'),
    stt: worker,
    tts,
    endSilenceMs: 400,
    longEndSilenceMs: 800,
    speculativeSilenceMs: 120,
    wakeRequired: true,
    reply: async function* () {
      await new Promise((resolve) => setTimeout(resolve, 300));
      yield 'تمام.';
    },
  });
  console.log(
    JSON.stringify({
      breathMs,
      turns: run.turns.map((turn) => ({
        transcript: turn.transcript,
        cancelled: turn.cancelled ?? false,
        speechMs: Math.round(turn.speechMs),
      })),
    }),
  );
}
await worker.close();

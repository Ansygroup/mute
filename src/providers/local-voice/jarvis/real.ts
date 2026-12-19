// Real human speech: three LibriSpeech clips, 16 kHz, one reader.
//
// The Arabic tests so far used Mute's own voice as the "person". This run uses a
// Recording of a human, so the VAD, the endpoint and the wake word meet real audio.
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { Whisper } from './stt.ts';
import { WorkerStt } from './stt-worker-client.ts';
import { Tts } from './tts.ts';
import { runLoop } from './loop.ts';
import { readWav, silence, concat } from './wav.ts';

const root =
  process.argv.find((item) => item.startsWith('--root='))?.split('=')[1] ?? process.cwd();
const out = join(root, 'results5');
mkdirSync(out, { recursive: true });
const meta = JSON.parse(readFileSync(join(root, 'real/meta.json'), 'utf8')) as {
  id: string;
  text: string;
  path: string;
}[];

const whisperDir = join(root, 'models/sherpa-onnx-whisper-tiny');
const whisper = new Whisper({
  encoder: join(whisperDir, 'tiny-encoder.int8.onnx'),
  decoder: join(whisperDir, 'tiny-decoder.int8.onnx'),
  tokens: join(whisperDir, 'tiny-tokens.txt'),
  language: 'en',
});
const worker = new WorkerStt({
  encoder: join(whisperDir, 'tiny-encoder.int8.onnx'),
  decoder: join(whisperDir, 'tiny-decoder.int8.onnx'),
  tokens: join(whisperDir, 'tiny-tokens.txt'),
  language: 'en',
});
await new Promise((resolve) => setTimeout(resolve, 3000));

const tts = await Tts.create(join(root, 'models/mute-tts'));
await tts.warm();

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9' ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}
function wordError(reference: string, heard: string): number {
  const a = words(reference);
  const b = words(heard);
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return a.length ? row[b.length]! / a.length : 0;
}

const rows = [];
for (const clip of meta) {
  const wave = readWav(clip.path);
  const durationMs = Math.round((wave.samples.length / wave.sampleRate) * 1000);
  const direct = whisper.transcribe(wave.samples);

  const run = await runLoop(concat([silence(500, 16000), wave.samples, silence(1500, 16000)]), {
    vadPath: join(root, 'models/silero_vad.onnx'),
    stt: worker,
    tts,
    endSilenceMs: 400,
    longEndSilenceMs: 800,
    speculativeSilenceMs: 120,
    wakeRequired: true,
    reply: async function* () {
      yield 'OK.';
    },
  });
  const turn = run.turns[0];
  rows.push({
    id: clip.id,
    seconds: Math.round(durationMs / 100) / 10,
    reference: clip.text,
    heardDirect: direct.text,
    wer: Math.round(wordError(clip.text, direct.text) * 100) / 100,
    turns: run.turns.length,
    vadSpeechMs: turn ? Math.round(turn.speechMs) : null,
    vadMissedTailMs: turn ? durationMs - Math.round(turn.speechMs) : null,
    wake: turn ? turn.wake.heard : null,
    transcript: turn?.transcript,
    sttReadyMs: turn ? Math.round(turn.sttReadyMs) : null,
    firstAudioMs: turn ? Math.round(turn.firstAudioMs) : null,
    maxFrameGapMs: Math.round(run.maxFrameGapMs),
  });
}
console.log(JSON.stringify(rows, null, 2));
await worker.close();

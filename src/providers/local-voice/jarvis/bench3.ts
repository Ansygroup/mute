// Third measurement run: the reply streamed clause by clause, and what an English
// Voice costs next to the Arabic one.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { WorkerStt } from './stt-worker-client.ts';
import { Tts } from './tts.ts';
import { runLoop, wholeReply } from './loop.ts';
import { clauseStream } from './reply.ts';
import { readWav, resample, silence, concat } from './wav.ts';

const require = createRequire(import.meta.url);
const { OfflineTts } = require('sherpa-onnx-node');

const root =
  process.argv.find((item) => item.startsWith('--root='))?.split('=')[1] ?? process.cwd();
const models = join(root, 'models');
const out = join(root, 'results3');
mkdirSync(out, { recursive: true });
const whisperDir = join(models, 'sherpa-onnx-whisper-tiny');

const REPLY = 'تمام. الأخبار النهاردة هادية، وفي حاجة واحدة مستنياك ترد عليها.';

async function* simulatedProvider(
  text: string,
  ttftMs: number,
  charsPerSecond: number,
): AsyncGenerator<string> {
  await new Promise((resolve) => setTimeout(resolve, ttftMs));
  const step = Math.max(1, Math.round(charsPerSecond / 20));
  for (let index = 0; index < text.length; index += step) {
    await new Promise((resolve) => setTimeout(resolve, (step / charsPerSecond) * 1000));
    yield text.slice(index, index + step);
  }
}

async function main() {
  const report: Record<string, unknown> = {};
  const tts = await Tts.create(join(models, 'mute-tts'));
  await tts.warm();

  const wakeWav = await tts.wav('يا ميوت، إيه الأخبار النهاردة؟');
  writeFileSync(join(out, 'wake.wav'), wakeWav);
  const wave = readWav(join(out, 'wake.wav'));
  const stream = concat([
    silence(600, 16000),
    resample(wave.samples, wave.sampleRate, 16000),
    silence(1400, 16000),
  ]);

  const worker = new WorkerStt({
    encoder: join(whisperDir, 'tiny-encoder.int8.onnx'),
    decoder: join(whisperDir, 'tiny-decoder.int8.onnx'),
    tokens: join(whisperDir, 'tiny-tokens.txt'),
    language: 'ar',
  });
  await new Promise((resolve) => setTimeout(resolve, 3000));

  const runs: Record<string, unknown> = {};
  const variants = [
    ['whole-300ms', () => wholeReply(REPLY, 300)],
    ['whole-1200ms', () => wholeReply(REPLY, 1200)],
    ['stream-250ms-30cps', () => clauseStream(simulatedProvider(REPLY, 250, 30))],
  ] as const;
  for (const entry of variants) {
    const run = await runLoop(stream, {
      vadPath: join(models, 'silero_vad.onnx'),
      stt: worker,
      tts,
      endSilenceMs: 500,
      speculativeSilenceMs: 120,
      wakeRequired: true,
      reply: entry[1],
    });
    const turn = run.turns[0];
    runs[entry[0]] = {
      sttReadyMs: turn ? Math.round(turn.sttReadyMs) : null,
      firstClauseMs: turn ? Math.round(turn.replyMs) : null,
      ttsFirstChunkMs: turn ? Math.round(turn.ttsFirstChunkMs) : null,
      firstAudioMs: turn ? Math.round(turn.firstAudioMs) : null,
      clauses: turn?.ttsChunks,
      said: turn?.replyText,
    };
  }
  report.runs = runs;

  report.rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  writeFileSync(join(out, 'bench3.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await worker.close();
}

await main();

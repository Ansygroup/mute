// The measurement run: real models, real audio, one CPU, no network.
//
// Run it with --root pointing at a directory holding models/ with
// Models: sherpa-onnx-whisper-{tiny,base}/, mute-tts/ and silero_vad.onnx.
//
// Every number here is produced by the same code the shipped loop uses. The
// Machine is a 1-vCPU container, so treat the milliseconds as a slow-hardware
// Floor, not as the owner's laptop.
import { writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Whisper } from './stt.ts';
import { matchWake } from './wake.ts';
import { Tts } from './tts.ts';
import { runLoop, wholeReply, type TurnReport } from './loop.ts';
import { readWav, resample, silence, concat } from './wav.ts';

const arg = (name: string, fallback: string) =>
  process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
// The root is an argument, not an environment variable: this file lives under src/providers,
// Where configuration belongs to server composition and not to a module's own process.env.
const root = arg('root', process.cwd());
const models = join(root, 'models');
const out = join(root, 'results');
mkdirSync(out, { recursive: true });
const which = arg('model', 'tiny') as 'tiny' | 'base';
const endMs = Number(arg('end', '300'));
const specMs = Number(arg('spec', '120'));
const replyDelayMs = Number(arg('reply', '0'));

const UTTERANCES = [
  { id: 'wake-question', text: 'يا ميوت، إيه الأخبار النهاردة؟', expectWake: true },
  { id: 'wake-command', text: 'يا ميوت، افتح لي ملف المشروع.', expectWake: true },
  { id: 'plain-1', text: 'أنا رايح الشغل بكرة الصبح الساعة سبعة.', expectWake: false },
  { id: 'plain-2', text: 'عايز أخلص التقرير قبل ما أنام.', expectWake: false },
  { id: 'trap-death', text: 'الفيلم ده يموت من الضحك.', expectWake: false },
  // Mute's Arabic voice cannot say English at all: the English trap is left out,
  // And that gap is reported as a finding rather than papered over.
];

const REPLY = 'تمام. الأخبار النهاردة هادية، وفي حاجة واحدة مستنياك.';

async function main() {
  const report: Record<string, unknown> = { model: which, endMs, specMs, replyDelayMs };

  const tts = await Tts.create(join(models, 'mute-tts'));
  report.ttsLoadMs = round(tts.loadMs);
  await tts.warm();
  report.ttsWarmMs = round(tts.warmMs);

  const clips: {
    id: string;
    expectWake: boolean;
    samples: Float32Array;
    text: string;
    ttsMs: number;
  }[] = [];
  for (const utterance of UTTERANCES) {
    const started = performance.now();
    const wav = await tts.wav(utterance.text);
    const ttsMs = performance.now() - started;
    const file = join(out, `clip-${utterance.id}.wav`);
    writeFileSync(file, wav);
    const wave = readWav(file);
    if (wave.samples.length < 16000 * 0.4) {
      console.error(
        `clip ${utterance.id} came out empty (${wave.samples.length} samples); skipped`,
      );
      continue;
    }
    clips.push({
      id: utterance.id,
      expectWake: utterance.expectWake,
      samples: resample(wave.samples, wave.sampleRate, 16000),
      text: utterance.text,
      ttsMs,
    });
  }
  report.clipMs = clips.map((clip) => ({
    id: clip.id,
    ms: round(clip.ttsMs),
    seconds: round(clip.samples.length / 16000),
  }));

  const whisperDir = join(models, `sherpa-onnx-whisper-${which}`);
  const stt = new Whisper({
    encoder: join(whisperDir, `${which}-encoder.int8.onnx`),
    decoder: join(whisperDir, `${which}-decoder.int8.onnx`),
    tokens: join(whisperDir, `${which}-tokens.txt`),
    language: 'ar',
  });
  report.sttLoadMs = round(stt.loadMs);
  // The loop decodes off the main thread in the shipped path, so its transcriber is
  // Asynchronous; this recogniser decodes in process, and the adapter below lets the loop
  // Drive it without pretending the decode is awaited.
  const transcriber = { transcribe: async (samples: Float32Array) => stt.transcribe(samples) };

  report.stt = clips.map((clip) => {
    const result = stt.transcribe(clip.samples);
    return { id: clip.id, ms: round(result.ms), text: result.text };
  });

  const spawnTimes: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' });
    spawnTimes.push(performance.now() - started);
  }
  report.processSpawnMs = round(spawnTimes.sort((a, b) => a - b)[1] ?? spawnTimes[0]!);

  if (process.argv.includes('--wake-only')) {
    report.wake = clips.map((clip) => ({
      id: clip.id,
      expectWake: clip.expectWake,
      text: stt.transcribe(clip.samples).text,
      heard: matchWake(stt.transcribe(clip.samples).text).heard,
    }));
    writeFileSync(join(out, `wake-${which}.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report.wake, null, 2));
    return;
  }

  const scenarios: Record<string, unknown> = {};
  let after: { vadFrameMs: number; vadFrames: number } = { vadFrameMs: 0, vadFrames: 0 };
  for (const clip of clips) {
    const stream = concat([silence(600, 16000), clip.samples, silence(1400, 16000)]);
    const before = await runLoop(stream, {
      vadPath: join(models, 'silero_vad.onnx'),
      stt: transcriber,
      tts,
      endSilenceMs: 700,
      speculativeSilenceMs: 100000,
      wakeRequired: false,
      reply: () => wholeReply(REPLY),
    });
    const afterRun = await runLoop(stream, {
      vadPath: join(models, 'silero_vad.onnx'),
      stt: transcriber,
      tts,
      endSilenceMs: endMs,
      speculativeSilenceMs: specMs,
      wakeRequired: true,
      reply: () => wholeReply(REPLY, replyDelayMs),
    });
    const b = before.turns[0];
    const a = afterRun.turns[0];
    after = afterRun;
    scenarios[clip.id] = {
      expectWake: clip.expectWake,
      before: b ? summarise(b) : null,
      // What Mute pays today: whisper.cpp is spawned per chunk, so the model loads again.
      beforeRealisticMs: b
        ? round(b.firstAudioMs + Number(report.sttLoadMs) + Number(report.processSpawnMs))
        : null,
      after: a ? summarise(a) : null,
      wakeCorrect: a ? a.wake.heard === clip.expectWake : false,
    };
  }
  report.scenarios = scenarios;
  report.vad = {
    frameMs: round(after.vadFrameMs),
    frames: after.vadFrames,
    dutyPercent: round((after.vadFrameMs / 32) * 100),
  };

  const usage = process.cpuUsage();
  report.cpu = { userMs: round(usage.user / 1000), systemMs: round(usage.system / 1000) };
  report.rssMb = round(process.memoryUsage().rss / 1024 / 1024);

  writeFileSync(
    join(out, `bench-${which}-end${endMs}-reply${replyDelayMs}.json`),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}

function summarise(turn: TurnReport) {
  return {
    transcript: turn.transcript,
    speechMs: round(turn.speechMs),
    sttAfterEndMs: round(turn.sttAfterEndMs),
    sttSavedMs: round(turn.sttSavedMs),
    replyMs: round(turn.replyMs),
    ttsFirstChunkMs: round(turn.ttsFirstChunkMs),
    firstAudioMs: round(turn.firstAudioMs),
  };
}

const round = (value: number) => Math.round(value * 10) / 10;

await main();

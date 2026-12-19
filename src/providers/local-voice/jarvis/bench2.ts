// Second measurement run: the decoder off the main thread, the reply stage in the
// Chain, and the wake word against normal speech and noise.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Whisper } from './stt.ts';
import { WorkerStt } from './stt-worker-client.ts';
import { Tts } from './tts.ts';
import { runLoop, type TurnReport } from './loop.ts';
import { matchWake } from './wake.ts';
import { readWav, resample, silence, concat } from './wav.ts';

const root =
  process.argv.find((item) => item.startsWith('--root='))?.split('=')[1] ?? process.cwd();
const models = join(root, 'models');
const out = join(root, 'results2');
mkdirSync(out, { recursive: true });
const which = 'tiny';
const whisperDir = join(models, `sherpa-onnx-whisper-${which}`);

const SENTENCES = [
  { id: 'wake-1', text: 'يا ميوت، إيه الأخبار النهاردة؟', wake: true },
  { id: 'wake-2', text: 'يا ميوت، افتح لي ملف المشروع.', wake: true },
  { id: 'talk-1', text: 'أنا رايح الشغل بكرة الصبح الساعة سبعة.', wake: false },
  { id: 'talk-2', text: 'عايز أخلص التقرير قبل ما أنام.', wake: false },
  { id: 'talk-3', text: 'الفيلم ده يموت من الضحك.', wake: false },
  { id: 'talk-4', text: 'المدير قال إن الاجتماع اتأجل للأسبوع الجاي.', wake: false },
  { id: 'talk-5', text: 'فاضل لي صفحتين وأخلص الكتاب.', wake: false },
  { id: 'talk-6', text: 'العربية محتاجة زيت قبل السفر.', wake: false },
  { id: 'talk-7', text: 'خد بالك من الوقت، الطيارة بدري.', wake: false },
  { id: 'talk-8', text: 'ممكن نتكلم بكرة بعد الضهر؟', wake: false },
  { id: 'talk-9', text: 'النت واقف من الصبح والمشكلة في الراوتر.', wake: false },
  { id: 'talk-10', text: 'كتبت الملاحظات في الدفتر اللي جانب السرير.', wake: false },
];

const REPLY = 'تمام. الأخبار النهاردة هادية، وفي حاجة واحدة مستنياك.';

function noise(seconds: number, level: number): Float32Array {
  const out = new Float32Array(seconds * 16000);
  for (let i = 0; i < out.length; i += 1) out[i] = (Math.random() * 2 - 1) * level;
  return out;
}

function babble(a: Float32Array, b: Float32Array, level: number): Float32Array {
  const length = Math.max(a.length, b.length);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1)
    out[i] = ((a[i % a.length] ?? 0) + (b[i % b.length] ?? 0)) * level;
  return out;
}

async function main() {
  const report: Record<string, unknown> = {};
  const tts = await Tts.create(join(models, 'mute-tts'));
  await tts.warm();

  const clips: { id: string; wake: boolean; samples: Float32Array }[] = [];
  for (const sentence of SENTENCES) {
    const wav = await tts.wav(sentence.text);
    const file = join(out, `${sentence.id}.wav`);
    writeFileSync(file, wav);
    const wave = readWav(file);
    if (wave.samples.length < 6400) continue;
    clips.push({
      id: sentence.id,
      wake: sentence.wake,
      samples: resample(wave.samples, wave.sampleRate, 16000),
    });
  }
  const noiseClip = noise(3, 0.05);
  const babbleClip = babble(clips[2]!.samples, clips[4]!.samples, 0.5);
  const clipsAll = [
    ...clips,
    { id: 'noise-white', wake: false, samples: noiseClip },
    { id: 'noise-babble', wake: false, samples: babbleClip },
  ];

  const whisper = new Whisper({
    encoder: join(whisperDir, `${which}-encoder.int8.onnx`),
    decoder: join(whisperDir, `${which}-decoder.int8.onnx`),
    tokens: join(whisperDir, `${which}-tokens.txt`),
    language: 'ar',
  });
  const sync = { transcribe: async (samples: Float32Array) => whisper.transcribe(samples) };
  const worker = new WorkerStt({
    encoder: join(whisperDir, `${which}-encoder.int8.onnx`),
    decoder: join(whisperDir, `${which}-decoder.int8.onnx`),
    tokens: join(whisperDir, `${which}-tokens.txt`),
    language: 'ar',
  });
  await new Promise((resolve) => setTimeout(resolve, 3000));
  report.workerLoadMs = Math.round(worker.loadMs);

  const wakeRows: { id: string; expect: boolean; heard: boolean; text: string }[] = [];
  for (const clip of clipsAll) {
    const { text } = await worker.transcribe(clip.samples);
    wakeRows.push({ id: clip.id, expect: clip.wake, heard: matchWake(text).heard, text });
  }
  report.wake = wakeRows;
  report.wakeFalsePositives = wakeRows.filter((row) => row.heard && !row.expect).length;
  report.wakeMisses = wakeRows.filter((row) => !row.heard && row.expect).length;
  report.wakeClips = wakeRows.length;

  const provider = async (): Promise<string> => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return REPLY;
  };

  const stream = concat([silence(600, 16000), clips[0]!.samples, silence(1400, 16000)]);
  const runs: Record<string, unknown> = {};
  for (const entry of [
    ['sync', sync],
    ['worker', worker],
  ] as const) {
    const name = entry[0];
    const transcriber = entry[1];
    // A 10 ms heartbeat: if the main thread is blocked by a decode, this drifts.
    let lastBeat = performance.now();
    let maxBeatGap = 0;
    const beat = setInterval(() => {
      const now = performance.now();
      maxBeatGap = Math.max(maxBeatGap, now - lastBeat);
      lastBeat = now;
    }, 10);
    const run = await runLoop(stream, {
      vadPath: join(models, 'silero_vad.onnx'),
      stt: transcriber,
      tts,
      endSilenceMs: 500,
      speculativeSilenceMs: 120,
      wakeRequired: true,
      reply: provider,
    });
    clearInterval(beat);
    const turn = run.turns[0];
    runs[name] = {
      maxHeartbeatGapMs: Math.round(maxBeatGap),
      maxFrameGapMs: Math.round(run.maxFrameGapMs),
      firstAudioMs: turn ? Math.round(turn.firstAudioMs) : null,
      sttReadyMs: turn ? Math.round(turn.sttReadyMs) : null,
      replyMs: turn ? Math.round(turn.replyMs) : null,
      ttsFirstChunkMs: turn ? Math.round(turn.ttsFirstChunkMs) : null,
      transcript: turn?.transcript,
    };
  }
  report.runs = runs;

  const noiseRun = await runLoop(concat([silence(500, 16000), babbleClip, silence(1000, 16000)]), {
    vadPath: join(models, 'silero_vad.onnx'),
    stt: worker,
    tts,
    endSilenceMs: 500,
    speculativeSilenceMs: 120,
    wakeRequired: true,
    reply: provider,
  });
  report.babble = {
    turns: noiseRun.turns.length,
    woke: noiseRun.turns.filter((turn: TurnReport) => turn.wake.heard).length,
    transcripts: noiseRun.turns.map((turn: TurnReport) => turn.transcript),
  };

  report.rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  writeFileSync(join(out, 'bench2.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await worker.close();
}

await main();

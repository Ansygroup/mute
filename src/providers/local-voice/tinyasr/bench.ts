// What tinyasr hears on real audio, and what it costs: the spike's measuring stick, not a test.
//
// Usage (a built sidecar and a manifest of { wav, text } pairs, the text being the reference):
//   npx tsx src/providers/local-voice/tinyasr/bench.ts --manifest /tmp/fleurs-manifest.json --limit 30
//   ... --language ar-EG --stream 5
//
// The audio goes through the same steps as dictation in the app: decodeLocalAudio, then
// speechChunks, then one decode per chunk, joined by mergeTranscriptText.
import { readFile, writeFile } from 'node:fs/promises';
import { decodeLocalAudio } from '../../pi/audio-decode.ts';
import { mergeTranscriptText } from '../../../shared/live-transcription.ts';
import { speechChunks, trimSilence } from '../../../shared/voice-audio.ts';
import { createTinyAsrSidecar } from './client.ts';

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const manifestPath = option('manifest');
if (!manifestPath) throw new Error('Pass --manifest with a JSON array of { wav, text }.');
const limit = Number(option('limit') ?? 30);
const language = option('language') ?? 'ar';
const streamCount = Number(option('stream') ?? 0);
const binary = option('binary') ?? 'tinyasr-sidecar';
const asrModel = option('asr') ?? '/tmp/tinyasr-models/ar.tzf';
const vadModel = option('vad') ?? '/tmp/tinyasr-models/silero_vad.onnx';
const threads = Number(option('threads') ?? 1);
const out = option('out');

interface Item {
  wav: string;
  text: string;
}

const all = JSON.parse(await readFile(manifestPath, 'utf8')) as Item[];
// Spread the sample over the whole set: a speaker's neighbours in the list are the same voice.
const stride = Math.max(1, Math.floor(all.length / limit));
const items = all.filter((_, index) => index % stride === 0).slice(0, limit);

/** Arabic as the comparison needs it: no diacritics, one alef, one ya, one ta marbuta, no punctuation. */
export function normalizeArabic(text: string): string {
  return text
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064a')
    .replace(/\u0629/g, '\u0647')
    .replace(/[\u0624]/g, '\u0648')
    .replace(/[\u0626]/g, '\u064a')
    .replace(/[^\u0621-\u063a\u0641-\u064a0-9a-z ]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function distance<T>(a: T[], b: T[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

export function errorRate(reference: string, hypothesis: string, unit: 'word' | 'char'): number {
  const split = (text: string) =>
    unit === 'word' ? text.split(' ').filter(Boolean) : [...text.replace(/ /g, '')];
  const expected = split(normalizeArabic(reference));
  const heard = split(normalizeArabic(hypothesis));
  if (!expected.length) return heard.length ? 1 : 0;
  return distance(expected, heard) / expected.length;
}

const sidecar = createTinyAsrSidecar({
  binary,
  asrModel,
  vadModel,
  language,
  threads,
  beam: Number(option('beam') ?? 4),
});

const handshake = await sidecar.ready();
const rows: {
  wav: string;
  audioMs: number;
  decodeMs: number;
  reference: string;
  heard: string;
  wer: number;
  cer: number;
}[] = [];

for (const item of items) {
  const bytes = await readFile(item.wav);
  const samples = await decodeLocalAudio(new Uint8Array(bytes), 'audio/wav');
  const trimmed = trimSilence(samples, 16_000);
  if (!trimmed.heard) continue;
  let heard = '';
  let decodeMs = 0;
  for (const chunk of speechChunks(trimmed.samples, { sampleRate: 16_000 })) {
    const decoded = await sidecar.decode(chunk);
    decodeMs += decoded.ms;
    if (decoded.text)
      heard = [heard, mergeTranscriptText(heard, decoded.text)].filter(Boolean).join(' ');
  }
  const audioMs = (trimmed.samples.length / 16_000) * 1000;
  rows.push({
    wav: item.wav,
    audioMs,
    decodeMs,
    reference: item.text,
    heard,
    wer: errorRate(item.text, heard, 'word'),
    cer: errorRate(item.text, heard, 'char'),
  });
}

const rssAfterDecodes = await sidecar.rssBytes();

// A live session on the same clips: frames in, events out, no button. A microphone sends one 32 ms
// frame every 32 ms, so the frames are paced that way. The latency that matters is from the last
// word the person said to the transcript locking: the model's own word timestamps give the first
// half, and the audio position of the frame that carried the commit gives the second.
const streamed: {
  wav: string;
  firstPartialMs: number;
  commitAfterLastWordMs: number;
  endOfTurnP: number | null;
  pushMs: number;
  heard: string;
}[] = [];
for (const item of items.slice(0, streamCount)) {
  const bytes = await readFile(item.wav);
  const samples = await decodeLocalAudio(new Uint8Array(bytes), 'audio/wav');
  await sidecar.open();
  const frame = 512;
  const frameMs = (frame / 16_000) * 1000;
  const trailing = new Float32Array(16_000 * 3);
  const all = new Float32Array(samples.length + trailing.length);
  all.set(samples);
  let started = 0;
  let firstPartial = 0;
  let commitAfterLastWord = 0;
  let endOfTurnP: number | null = null;
  let pushes = 0;
  let pushMs = 0;
  let heard = '';
  for (let offset = 0; offset < all.length; offset += frame) {
    const slice = all.subarray(offset, offset + frame);
    if (offset === 0) started = performance.now();
    const before = performance.now();
    const events = await sidecar.push(slice);
    const at = performance.now();
    pushMs += at - before;
    pushes += 1;
    const positionMs = (Math.min(offset + frame, samples.length) / 16_000) * 1000;
    for (const event of events) {
      if (event.type === 'partial' && !firstPartial && event.open.length)
        firstPartial = at - started;
      if (event.type === 'eou' && event.p > 0.5 && endOfTurnP === null) endOfTurnP = event.p;
      if (event.type === 'commit') {
        const words = event.words;
        heard = [heard, words.map((word) => word.text).join(' ')].join(' ').trim();
        const lastWord = words.at(-1);
        if (!commitAfterLastWord && lastWord)
          commitAfterLastWord = positionMs - lastWord.end * 1000;
      }
    }
    if (commitAfterLastWord) break;
    const spent = performance.now() - before;
    if (spent < frameMs) await new Promise((resolve) => setTimeout(resolve, frameMs - spent));
  }
  if (!commitAfterLastWord) {
    for (const event of await sidecar.finish()) {
      if (event.type === 'commit') {
        const words = event.words;
        heard = [heard, words.map((word) => word.text).join(' ')].join(' ').trim();
        const lastWord = words.at(-1);
        if (!commitAfterLastWord && lastWord)
          commitAfterLastWord = (samples.length / 16_000) * 1000 - lastWord.end * 1000;
      }
    }
  }
  streamed.push({
    wav: item.wav,
    firstPartialMs: Math.round(firstPartial),
    commitAfterLastWordMs: Math.round(commitAfterLastWord),
    endOfTurnP,
    pushMs: Number((pushMs / Math.max(1, pushes)).toFixed(2)),
    heard,
  });
  await sidecar.cancel();
}

await sidecar.close();

const mean = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? (sorted[Math.floor(sorted.length / 2)] ?? 0) : 0;
};
const audioSeconds = rows.reduce((total, row) => total + row.audioMs, 0) / 1000;
const decodeSeconds = rows.reduce((total, row) => total + row.decodeMs, 0) / 1000;
const report = {
  language,
  threads,
  beam: Number(option('beam') ?? 4),
  utterances: rows.length,
  handshakeMs: Math.round(handshake.loadMs),
  chunkMs: handshake.chunkMs,
  languages: handshake.languages,
  audioSeconds: Number(audioSeconds.toFixed(1)),
  decodeSeconds: Number(decodeSeconds.toFixed(2)),
  realtimeFactor: Number((audioSeconds / decodeSeconds).toFixed(1)),
  decodeMsMedian: Math.round(median(rows.map((row) => row.decodeMs))),
  decodeMsMean: Math.round(mean(rows.map((row) => row.decodeMs))),
  wer: Number(mean(rows.map((row) => row.wer)).toFixed(3)),
  cer: Number(mean(rows.map((row) => row.cer)).toFixed(3)),
  rssAfterDecodesMb: rssAfterDecodes ? Math.round(rssAfterDecodes / 1024 / 1024) : undefined,
  streamed,
  rows,
};

if (out) await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    { ...report, rows: report.rows.slice(0, 3), streamed: report.streamed.slice(0, 3) },
    null,
    2,
  ),
);

// The local Arabic voice: text to 24 kHz mono audio, on the CPU, with no key and
// No network once the model files are on disk.
//
// The pipeline is the reference one: expand numbers, split into phrases, add
// Harakat, turn the phrases into phonemes, then let the network make the
// Waveform. Speech is produced one sentence at a time, so the first sentence is
// Audible while the rest is still being made; the caller can also ask for the
// Whole reply as one file.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { onnxRuntime, type OnnxSession } from './runtime.ts';
import { splitPhrases } from './arabic.ts';
import { createDiacritizer, type Diacritizer } from './diacritize.ts';
import { ensureModels, modelDirectory } from './models.ts';
import { expandNumbers } from './numbers.ts';
import { symbolsMatchModel, tokenize } from './text.ts';

const SAMPLE_RATE = 24_000;
const DEFAULT_VOICE = 0;

export interface SpeechModelMeta {
  sample_rate: number;
  max_tokens: number;
  voices: string[];
  symbols: string[];
}

export interface AudioChunk {
  /** The sentence this audio says. */
  text: string;
  wav: Buffer;
  /** Milliseconds from the request to this chunk being ready. */
  elapsedMs: number;
}

export interface LocalVoiceEngine {
  /** Synthesize one sentence or phrase; used by the streaming path. */
  say(text: string, signal?: AbortSignal): Promise<Buffer>;
  /** Audio for a whole reply, one chunk per sentence. */
  stream(text: string, signal?: AbortSignal): AsyncGenerator<AudioChunk>;
  /** Audio for a whole reply as one WAV file. */
  synthesize(text: string, signal?: AbortSignal): Promise<Buffer>;
  meta: SpeechModelMeta;
  close(): Promise<void>;
}

/** Split a reply into the pieces that are spoken one after another. */
export function speechChunks(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const sentences = normalized
    .split(/(?<=[.!?؟…])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= 220) {
      chunks.push(sentence);
      continue;
    }
    // A long sentence is read clause by clause, which keeps a slow first chunk
    // From holding up the reply, and a clause that is still long is packed word
    // By word.
    const clauses = sentence
      .split(/(?<=[،,;؛:])\s+/)
      .map((clause) => clause.trim())
      .filter(Boolean);
    for (const clause of clauses.length > 1 ? clauses : [sentence]) {
      if (clause.length <= 220) {
        chunks.push(clause);
        continue;
      }
      let piece = '';
      for (const word of clause.split(/\s+/)) {
        if (piece && piece.length + word.length + 1 > 220) {
          chunks.push(piece);
          piece = word;
        } else piece = piece ? `${piece} ${word}` : word;
      }
      if (piece) chunks.push(piece);
    }
  }
  return chunks;
}

function wavHeader(samples: number, sampleRate: number = SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples * 2, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples * 2, 40);
  return header;
}

/** Float samples at a known rate to a 16-bit mono WAV file. */
export function toWav(audio: Float32Array, sampleRate: number = SAMPLE_RATE): Buffer {
  const pcm = Buffer.alloc(audio.length * 2);
  for (let index = 0; index < audio.length; index += 1) {
    const value = Math.max(-1, Math.min(1, audio[index] ?? 0));
    pcm.writeInt16LE(Math.round(value * 32767), index * 2);
  }
  return Buffer.concat([wavHeader(audio.length, sampleRate), pcm]);
}

/**
 * Linear resampling, so a voice trained at another rate still speaks in the one format a
 * reply is joined in. Speech at these rates loses nothing a listener can hear, and the
 * alternative - two rates in one file - plays one of them at the wrong speed.
 */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (!(from > 0) || !(to > 0) || !Number.isFinite(from) || !Number.isFinite(to)) return samples;
  if (from === to) return samples;
  const length = Math.max(1, Math.round((samples.length * to) / from));
  const out = new Float32Array(length);
  const step = from / to;
  for (let index = 0; index < length; index += 1) {
    const position = index * step;
    const before = Math.floor(position);
    const after = Math.min(before + 1, samples.length - 1);
    const weight = position - before;
    out[index] = (samples[before] ?? 0) * (1 - weight) + (samples[after] ?? 0) * weight;
  }
  return out;
}

/** Join WAV files that share a format into one. */
export function joinWav(parts: Buffer[]): Buffer {
  if (parts.length === 1) return parts[0]!;
  const bodies = parts.map((part) => part.subarray(44));
  const samples = bodies.reduce((total, body) => total + body.length / 2, 0);
  return Buffer.concat([wavHeader(samples), ...bodies]);
}

export async function loadEngine(
  options: {
    directory?: string;
    onProgress?: (progress: number) => void;
  } = {},
): Promise<LocalVoiceEngine> {
  const directory = options.directory ?? modelDirectory();
  const paths = await ensureModels(directory, options.onProgress);
  const ort = await onnxRuntime();
  const meta = JSON.parse(
    await readFile(paths.get('speech.json') ?? join(directory, 'speech.json'), 'utf8'),
  ) as SpeechModelMeta;
  if (!symbolsMatchModel(meta.symbols))
    throw new Error('The voice model expects a different phoneme inventory than this build has.');
  const diacritizerConfig = JSON.parse(
    await readFile(paths.get('diacritizer.json') ?? join(directory, 'diacritizer.json'), 'utf8'),
  ) as { sym2id: Record<string, number> };
  const speech: OnnxSession = await ort.InferenceSession.create(paths.get('speech.onnx')!);
  const tagger: OnnxSession = await ort.InferenceSession.create(paths.get('diacritizer.onnx')!);
  const diacritizer: Diacritizer = createDiacritizer({
    session: tagger,
    config: diacritizerConfig,
    Tensor: ort.Tensor,
  });

  /** Tokens for one chunk, or null when there is nothing to say. */
  async function tokensFor(text: string) {
    const expanded = expandNumbers(text);
    const phrases = splitPhrases(expanded);
    if (!phrases.length) return null;
    const diacritized: string[] = [];
    for (const phrase of phrases) diacritized.push(await diacritizer.diacritize(phrase.phrase));
    return tokenize(expanded, diacritized);
  }

  async function say(text: string, signal?: AbortSignal): Promise<Buffer> {
    signal?.throwIfAborted();
    const tokens = await tokensFor(text);
    if (!tokens) return Buffer.alloc(0);
    signal?.throwIfAborted();
    const maxTokens = meta.max_tokens - 12;
    if (tokens.ids.length > maxTokens) {
      // Too long for one call: read it clause by clause.
      const parts = text
        .split(/(?<=[،,;؛:])\s+/)
        .map((part) => part.trim())
        .filter(Boolean);
      if (parts.length > 1) {
        const audio: Buffer[] = [];
        for (const part of parts) audio.push(await say(part, signal));
        return joinWav(audio);
      }
    }
    const int64 = (values: number[]) =>
      new ort.Tensor(
        'int64',
        BigInt64Array.from(values, (value) => BigInt(value)),
        [1, values.length],
      );
    const float32 = (value: number) => new ort.Tensor('float32', Float32Array.from([value]), [1]);
    const output = await speech.run({
      tokens: int64(tokens.ids),
      stress: int64(tokens.stress),
      voice: new ort.Tensor('int64', BigInt64Array.from([BigInt(DEFAULT_VOICE)]), [1]),
      speed: float32(1),
      pitch_shift: float32(0),
      pitch_range: float32(1),
    });
    signal?.throwIfAborted();
    const audio = output.audio ?? Object.values(output)[0];
    if (!audio) throw new Error('The voice returned no audio.');
    return toWav(audio.data as Float32Array);
  }

  async function* stream(text: string, signal?: AbortSignal): AsyncGenerator<AudioChunk> {
    const started = performance.now();
    for (const chunk of speechChunks(text)) {
      signal?.throwIfAborted();
      const wav = await say(chunk, signal);
      if (!wav.length) continue;
      yield { text: chunk, wav, elapsedMs: Math.round(performance.now() - started) };
    }
  }

  async function synthesize(text: string, signal?: AbortSignal): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const chunk of stream(text, signal)) parts.push(chunk.wav);
    return joinWav(parts);
  }

  return {
    meta,
    say,
    stream,
    synthesize,
    async close() {
      await speech.release?.();
      await tagger.release?.();
    },
  };
}

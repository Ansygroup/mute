import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SpeechProviderError, type LocalSpeechControls } from '../../ports/speech.ts';

const revision = 'bb53ee204431c90d314c1cc08d28d23e5b7927cc';
const origin = `https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/${revision}`;
const files = [
  [
    'base-encoder.int8.onnx',
    29_120_534,
    '0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11',
  ],
  [
    'base-decoder.int8.onnx',
    130_672_026,
    '9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d',
  ],
  ['base-tokens.txt', 816_730, 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126'],
] as const;

type ModelFile = (typeof files)[number];
type State = ReturnType<LocalSpeechControls['transcriptionStatus']>['state'];

export function localTranscriptionSupported(): boolean {
  return (
    (process.arch === 'x64' && ['darwin', 'linux', 'win32'].includes(process.platform)) ||
    (process.arch === 'arm64' && ['darwin', 'linux', 'win32'].includes(process.platform))
  );
}

async function verified(path: string, bytes: number, expected: string, signal: AbortSignal) {
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!info?.isFile() || info.size !== bytes) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  return hash.digest('hex') === expected;
}

async function download(directory: string, file: ModelFile, signal: AbortSignal) {
  const [name, bytes, expected] = file;
  const target = join(directory, name);
  if (await verified(target, bytes, expected, signal)) return;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(directory, '.download-'));
  try {
    const response = await fetch(`${origin}/${name}`, { signal });
    if (!response.ok || !response.body)
      throw new Error(`Download of ${name} failed (HTTP ${response.status}).`);
    let received = 0;
    const hash = createHash('sha256');
    const check = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > bytes) return callback(new Error(`${name} exceeded its pinned size.`));
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    const part = join(staging, name);
    await pipeline(Readable.fromWeb(response.body as never), check, createWriteStream(part), {
      signal,
    });
    if (received !== bytes || hash.digest('hex') !== expected)
      throw new Error(`${name} did not match its pinned size and checksum.`);
    signal.throwIfAborted();
    await rename(part, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

interface Stream {
  acceptWaveform(wave: { samples: Float32Array; sampleRate: number }): void;
  setOption(key: string, value: string): void;
}

interface Recognizer {
  createStream(): Stream;
  decodeAsync(stream: Stream): Promise<{ text: string }>;
}

function wait<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}

export function createLocalTranscriber(directory: string, timeoutMs: number) {
  const require = createRequire(import.meta.url);
  const controller = new AbortController();
  let engine: Promise<Recognizer> | undefined;
  let state: State = 'not_downloaded';
  let pending = 0;
  let queue: Promise<unknown> = Promise.resolve();

  async function load(): Promise<Recognizer> {
    try {
      const { OfflineRecognizer } = require('sherpa-onnx-node') as {
        OfflineRecognizer: { createAsync(config: unknown): Promise<Recognizer> };
      };
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]);
      state = 'downloading';
      for (const file of files) await download(directory, file, signal);
      signal.throwIfAborted();
      const recognizer = await OfflineRecognizer.createAsync({
        featConfig: { sampleRate: 16_000, featureDim: 80 },
        modelConfig: {
          whisper: {
            encoder: join(directory, files[0][0]),
            decoder: join(directory, files[1][0]),
            language: '',
            task: 'transcribe',
          },
          tokens: join(directory, files[2][0]),
          numThreads: 1,
          provider: 'cpu',
        },
        decodingMethod: 'greedy_search',
      });
      controller.signal.throwIfAborted();
      state = 'ready';
      return recognizer;
    } catch (error) {
      state = 'failed';
      engine = undefined;
      const detail =
        error instanceof Error && !('code' in error) ? ` ${error.message.split('\n')[0]}` : '';
      throw new SpeechProviderError(
        `On-device transcription could not start.${detail} Check the connection for the first download, then try again.`,
      );
    }
  }

  function ready(signal?: AbortSignal) {
    signal?.throwIfAborted();
    controller.signal.throwIfAborted();
    // Deferring load keeps a synchronous require failure from leaving a rejected engine cached.
    return wait((engine ??= Promise.resolve().then(load)), signal);
  }

  return {
    async prepare(signal?: AbortSignal) {
      await ready(signal);
    },
    status: () => ({ state }),
    async decode(samples: Float32Array, language?: string, signal?: AbortSignal) {
      const recognizer = await ready(signal);
      signal?.throwIfAborted();
      if (pending >= 8)
        throw new SpeechProviderError('On-device transcription is busy. Try again.');
      const deadline = AbortSignal.timeout(timeoutMs);
      const workSignal = AbortSignal.any([
        controller.signal,
        deadline,
        ...(signal ? [signal] : []),
      ]);
      pending += 1;
      const work = queue.then(async () => {
        workSignal.throwIfAborted();
        const stream = recognizer.createStream();
        const lang = language?.toLowerCase().split(/[-_]/)[0];
        if (lang && lang !== 'auto') stream.setOption('language', lang);
        stream.acceptWaveform({ samples, sampleRate: 16_000 });
        const result = await recognizer.decodeAsync(stream);
        workSignal.throwIfAborted();
        return result.text.trim();
      });
      queue = work.then(
        () => {
          pending -= 1;
        },
        () => {
          pending -= 1;
        },
      );
      try {
        return await wait(work, workSignal);
      } catch (error) {
        if (deadline.aborted && !signal?.aborted)
          throw new SpeechProviderError(
            'On-device transcription took too long. Try a shorter recording.',
          );
        throw error;
      }
    },
    async close() {
      controller.abort();
      await Promise.allSettled([queue, engine]);
      engine = undefined;
    },
  };
}

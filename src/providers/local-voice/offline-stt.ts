import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SpeechProviderError, type LocalSpeechControls } from '../../ports/speech.ts';

const revision = 'bb53ee204431c90d314c1cc08d28d23e5b7927cc';
const publishedOrigin = `https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/${revision}`;
/*
 * Where the pinned files come from. The default is the published URL, so an unset environment is
 * byte-identical in behaviour and no shipped install changes what it fetches.
 *
 * The first-run check points this at a local server so it can stage a download that stops mid-file.
 * A firewall rule does not terminate a connection that is already up: run 53343604826 put the rule
 * on at 19% and the engine finished the download through it (`prepare input status=200 ms=3475
 * localInput=ready`), so the bar correctly returned to `Hold to talk` and the phase reported a bar
 * that had behaved. A stall has to be staged where the bytes stop, and that is here.
 */
const origin = process.env.MUTE_MODEL_ORIGIN?.trim() || publishedOrigin;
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

/** The whole model, as the progress is measured against it. */
export const modelDownloadBytes = files.reduce((total, [, bytes]) => total + bytes, 0);

/**
 * The tokens a second of audio is allowed to become. sherpa bounds a decode at this rate times
 * the audio's length, and its default of six leaves a 0.6 s turn three tokens: the measured
 * failure was "and light up" where the words were "and light up to that", and a 0.9 s turn lost
 * its last word and its full stop. Sixteen covers ordinary speech in English and Arabic several
 * times over, and it only ever raises a ceiling: a normal decode still stops at its own
 * end-of-text token, and past about fourteen seconds the context bound is what applies anyway.
 */
export const decodeTokensPerSecond = 16;

/** The options a stream is given before it reads audio. */
export function streamOptions(language?: string): Record<string, string> {
  const options: Record<string, string> = {
    max_tokens_per_second: String(decodeTokensPerSecond),
    max_context_tokens: '224',
  };
  const lang = language?.toLowerCase().split(/[-_]/)[0];
  if (lang && lang !== 'auto') options.language = lang;
  return options;
}

/**
 * How many threads the decoder gets. On-device speech to text is the one step on the hearing
 * path that costs real time: a turn costs about a sixth of its own length to decode on one core
 * (measured: 0.16 of realtime over a minute of continuous speech, mean turn 3.55 s in 577 ms).
 *
 * CPU inference keeps paying to about four threads and stops after that, so four is the cap. One
 * core is left for the loop, because a decoder that takes every core stalls the VAD, and a
 * stalled VAD is a person talking that the app does not hear start. An override wins over both
 * rules, so a machine that needs one thread can say so.
 */
export function decodeThreads(cores = availableParallelism(), override?: number): number {
  if (override !== undefined && Number.isFinite(override)) return Math.max(1, Math.trunc(override));
  return Math.max(1, Math.min(4, cores - 1));
}

/**
 * The first use of on-device speech downloads the model, and the download is 160 MB. Five
 * minutes, the deadline a decode gets, is 0.53 MB/s: a slow connection lost the person's first
 * sentence with a message that blamed the connection. A download is not a decode, so it gets its
 * own deadline.
 */
export const modelDownloadDeadlineMs = 20 * 60_000;

/**
 * A filesystem failure is not a connection failure. The person is told what the disk did, because
 * "check the connection" for a folder that cannot be written sends them to the wrong place and
 * fails in no time at all, which is not even the evidence of a slow download.
 */
export function modelStorageMessage(code: string | undefined): string | undefined {
  if (code === 'ENOSPC')
    return 'The disk is full, so the on-device speech model could not be saved. Free some space, then try again.';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
    return 'The on-device speech model could not be saved: its folder cannot be written to. Check that the folder is not read-only, then try again.';
  return undefined;
}

/**
 * A model file that is there but does not match its pinned size and checksum cannot be read, and
 * the only thing that replaces it is the download that just failed. "Check the connection" makes a
 * damaged model sound like the person's mistake; it is not, and the retry is the control they
 * already pressed.
 */
export const damagedModelMessage =
  'The speech model on this machine is damaged, so dictation cannot work until it is replaced. Connect once and Mute will replace it; press the voice control again after that.';

/**
 * Why the engine did not start, as the person should read it. One place, so the four causes cannot
 * drift into each other's sentences: a build with no engine, a disk that cannot hold the model, a
 * model that is damaged, and a download that simply did not arrive.
 */
export function modelFailureMessage(input: {
  code?: string | undefined;
  damaged: boolean;
  detail?: string | undefined;
}): string {
  if (input.code === 'MODULE_NOT_FOUND')
    return 'On-device transcription is not included in this build.';
  const storage = modelStorageMessage(input.code);
  if (storage) return storage;
  if (input.damaged) return damagedModelMessage;
  return `On-device transcription could not start.${input.detail ?? ''} Check the connection for the first download, then try again.`;
}

/**
 * A download that was killed leaves its staging directory behind, and the cleanup in `finally`
 * cannot run for a process that died. Nothing else removed them, so the folder kept one empty
 * directory per interruption, forever. Startup is the one moment when no download of ours can be
 * in flight, so that is where they are swept: a person who never retries still loses the orphan.
 */
export async function sweepStaleDownloads(directory: string): Promise<number> {
  const entries = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  });
  const stale = entries.filter((name) => name.startsWith('.download-'));
  await Promise.all(
    stale.map((name) => rm(join(directory, name), { recursive: true, force: true })),
  );
  return stale.length;
}

/** How far the download is, as the page shows it: whole percent, never past either end. */
export function modelDownloadPercent(done: number, received: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const percent = Math.floor(((done + received) / total) * 100);
  return Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
}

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

/** What a look at the pinned files can say: they are there, they are not, or the disk did not say. */
export type ModelOnDisk = 'present' | 'missing' | 'unknown';

/**
 * How long one look at the disk is reused.
 *
 * The status route that reads this is polled once a second by the voice bar, and a person deciding
 * whether the control works does not need a newer answer than a few seconds: the engine's own state
 * covers the case that moves fast (a download in flight is `downloading`, not this), and this only
 * answers for a model that was fetched by an earlier run of the app.
 */
export const modelOnDiskCacheMs = 5_000;

let lookedAt: { directory: string; at: number; answer: ModelOnDisk } | undefined;

/**
 * Whether the three pinned files are on disk, by size.
 *
 * `verified()` hashes them, which is 161 MB of reading and cannot sit inside a status request; this
 * asks only that each file is there at its pinned size, and `load()` still hashes them on the way in
 * and replaces a damaged one, so a file that is the right size and the wrong bytes is caught where
 * it is used rather than guessed at here.
 *
 * A folder that is not there is `missing`, which is the ordinary first run. Anything else the disk
 * says - a permission, a read error - is `unknown`, because a state nobody could read must not be
 * reported as either of the two answers the app acts on.
 */
export async function transcriptionModelOnDisk(
  directory: string,
  now: number = Date.now(),
): Promise<ModelOnDisk> {
  if (lookedAt && lookedAt.directory === directory && now - lookedAt.at < modelOnDiskCacheMs)
    return lookedAt.answer;
  let answer: ModelOnDisk = 'present';
  for (const [name, bytes] of files) {
    try {
      const info = await stat(join(directory, name));
      if (!info.isFile() || info.size !== bytes) {
        answer = 'missing';
        break;
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      answer = code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unknown';
      break;
    }
  }
  lookedAt = { directory, at: now, answer };
  return answer;
}

async function download(
  directory: string,
  file: ModelFile,
  signal: AbortSignal,
  onProgress?: (received: number) => void,
  onDamaged?: () => void,
) {
  const [name, bytes, expected] = file;
  const target = join(directory, name);
  const present = await stat(target).then(
    (info) => info.isFile(),
    () => false,
  );
  if (present && (await verified(target, bytes, expected, signal))) return;
  // Present and not intact: the fetch below is a repair, not a first download.
  if (present) onDamaged?.();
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
        onProgress?.(received);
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

export function createLocalTranscriber(directory: string, timeoutMs: number, threads?: number) {
  // Fire and forget: a failure to sweep must never stop the engine from loading.
  void sweepStaleDownloads(directory).catch(() => {});
  const require = createRequire(import.meta.url);
  const controller = new AbortController();
  let engine: Promise<Recognizer> | undefined;
  let state: State = 'not_downloaded';
  let progress: number | undefined;
  let pending = 0;
  let queue: Promise<unknown> = Promise.resolve();

  async function load(): Promise<Recognizer> {
    let damaged = false;
    try {
      const { OfflineRecognizer } = require('sherpa-onnx-node') as {
        OfflineRecognizer: { createAsync(config: unknown): Promise<Recognizer> };
      };
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(modelDownloadDeadlineMs),
      ]);
      state = 'downloading';
      let done = 0;
      for (const file of files) {
        const bytes = file[1];
        await download(
          directory,
          file,
          signal,
          (received) => {
            progress = modelDownloadPercent(done, received, modelDownloadBytes);
          },
          () => {
            damaged = true;
          },
        );
        done += bytes;
        progress = modelDownloadPercent(done, 0, modelDownloadBytes);
      }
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
          numThreads: decodeThreads(availableParallelism(), threads),
          provider: 'cpu',
        },
        decodingMethod: 'greedy_search',
      });
      controller.signal.throwIfAborted();
      state = 'ready';
      return recognizer;
    } catch (error) {
      state = 'failed';
      progress = undefined;
      engine = undefined;
      // One chooser for four causes: a build with no engine, a disk that cannot hold the model, a
      // model that is damaged, and a download that did not arrive.
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      const detail =
        error instanceof Error && !('code' in error) ? ` ${error.message.split('\n')[0]}` : '';
      throw new SpeechProviderError(modelFailureMessage({ code, damaged, detail }));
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
    status: () => ({
      state,
      ...(state === 'downloading' && progress !== undefined ? { progress } : {}),
    }),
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
        for (const [key, value] of Object.entries(streamOptions(language)))
          stream.setOption(key, value);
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

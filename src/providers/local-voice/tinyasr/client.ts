// tinyasr as Mute's ear, in a sidecar process. The library is Rust with a C API and no Node
// binding, so the app cannot load it in-process: it runs as one small process that holds the model
// for the life of the app, and the app speaks to it over stdin/stdout.
//
// One request at a time, in the order they are made: the sidecar has a single recognizer and the
// live loop is the only caller.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile } from 'node:fs/promises';

export interface TinyAsrOptions {
  binary: string;
  asrModel: string;
  vadModel: string;
  /** Exactly one code from the model's own list, e.g. 'ar' or 'ar-EG'. The library never guesses. */
  language: string;
  threads?: number;
  beam?: number;
  timeoutMs?: number;
}

export interface TinyAsrHandshake {
  loadMs: number;
  chunkMs: number;
  languages: string[];
}

export interface TinyAsrWord {
  text: string;
  start: number;
  end: number;
}

export type TinyAsrEvent =
  | { type: 'commit'; words: TinyAsrWord[] }
  | { type: 'replace'; words: TinyAsrWord[] }
  | { type: 'partial'; open: TinyAsrWord[]; tail: TinyAsrWord[] }
  | { type: 'eou'; at: number; p: number };

export interface TinyAsrDecoded {
  text: string;
  words: TinyAsrWord[];
  /** Decode time for this utterance, measured inside the sidecar. */
  ms: number;
  audioMs: number;
}

const frameSamples = 16_000 * 600;

function frame(samples: Float32Array): Buffer {
  if (samples.length > frameSamples)
    throw new Error('The frame is longer than ten minutes of audio.');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(samples.length, 0);
  return Buffer.concat([
    header,
    Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength),
  ]);
}

/**
 * A sidecar that has not answered in time is not slow, it is stuck: a live loop cannot wait behind
 * it, so the process is killed and the next call starts a new one.
 */
export class TinyAsrSidecarError extends Error {}

export function createTinyAsrSidecar(options: TinyAsrOptions) {
  const timeoutMs = options.timeoutMs ?? 120_000;
  let child: ChildProcessWithoutNullStreams | undefined;
  let handshake: Promise<TinyAsrHandshake> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let buffered = '';
  let pending: { resolve: (line: string) => void; reject: (error: Error) => void } | undefined;
  let stderr = '';

  function fail(error: Error) {
    pending?.reject(error);
    pending = undefined;
    child?.kill('SIGKILL');
    child = undefined;
    handshake = undefined;
  }

  function line(): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        fail(new TinyAsrSidecarError(`tinyasr did not answer within ${timeoutMs} ms.`));
      }, timeoutMs);
      pending = {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });
  }

  function start(): Promise<TinyAsrHandshake> {
    handshake ??= (async () => {
      const args = [
        '--asr',
        options.asrModel,
        '--vad',
        options.vadModel,
        '--lang',
        options.language,
        '--threads',
        String(options.threads ?? 1),
        '--beam',
        String(options.beam ?? 4),
      ];
      const started = performance.now();
      const running = spawn(options.binary, args, { stdio: ['pipe', 'pipe', 'pipe'] });
      child = running;
      stderr = '';
      running.stderr.setEncoding('utf8');
      running.stderr.on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-2_000);
      });
      running.once('error', (error) =>
        fail(new TinyAsrSidecarError(`tinyasr could not start: ${error.message}`)),
      );
      running.once('exit', (code) => {
        if (child !== running) return;
        fail(new TinyAsrSidecarError(`tinyasr exited (code ${code}). ${stderr.trim()}`.trim()));
      });
      running.stdout.setEncoding('utf8');
      running.stdout.on('data', (chunk: string) => {
        buffered += chunk;
        for (;;) {
          const end = buffered.indexOf('\n');
          if (end < 0) break;
          const answer = buffered.slice(0, end);
          buffered = buffered.slice(end + 1);
          const waiting = pending;
          pending = undefined;
          waiting?.resolve(answer);
        }
      });
      const first = JSON.parse(await line()) as {
        ready?: boolean;
        loadMs?: number;
        chunkMs?: number;
        languages?: string[];
      };
      if (!first.ready)
        throw new TinyAsrSidecarError(`tinyasr did not report ready. ${stderr.trim()}`.trim());
      const result = {
        loadMs: first.loadMs ?? performance.now() - started,
        chunkMs: first.chunkMs ?? 0,
        languages: first.languages ?? [],
      };
      if (!result.languages.includes(options.language))
        throw new TinyAsrSidecarError(
          `tinyasr has no ${options.language} in this model: ${result.languages.join(', ')}.`,
        );
      return result;
    })();
    return handshake;
  }

  async function request(opcode: string, payload?: Buffer): Promise<string> {
    await start();
    const running = child;
    if (!running) throw new TinyAsrSidecarError('tinyasr is not running.');
    const work = (async () => {
      const answer = line();
      running.stdin.write(opcode);
      if (payload) running.stdin.write(payload);
      return answer;
    })();
    queue = work.catch(() => {});
    return work;
  }

  return {
    ready: start,
    /** A whole utterance through the full-context pass, which is what dictation does. */
    async decode(samples: Float32Array): Promise<TinyAsrDecoded> {
      const answer = JSON.parse(await request('D', frame(samples))) as {
        op: string;
        ms?: number;
        audioMs?: number;
        pieces?: TinyAsrWord[];
        error?: string;
      };
      if (answer.error) throw new TinyAsrSidecarError(answer.error);
      const words = answer.pieces ?? [];
      return {
        text: words
          .map((word) => word.text)
          .join(' ')
          .trim(),
        words,
        ms: answer.ms ?? 0,
        audioMs: answer.audioMs ?? (samples.length / 16_000) * 1000,
      };
    },
    /** A live session: frames in, events out, no button and no end-of-recording boundary. */
    async open(): Promise<void> {
      const answer = JSON.parse(await request('S')) as { ok?: boolean; error?: string };
      if (answer.error) throw new TinyAsrSidecarError(answer.error);
    },
    async push(samples: Float32Array): Promise<TinyAsrEvent[]> {
      const answer = JSON.parse(await request('P', frame(samples))) as { events?: TinyAsrEvent[] };
      return answer.events ?? [];
    },
    async finish(): Promise<TinyAsrEvent[]> {
      const answer = JSON.parse(await request('F')) as { events?: TinyAsrEvent[] };
      return answer.events ?? [];
    },
    async cancel(): Promise<void> {
      if (!child) return;
      await request('X').catch(() => {});
    },
    /** Resident memory of the sidecar, which is the whole cost of the ear on this machine. */
    async rssBytes(): Promise<number | undefined> {
      const pid = child?.pid;
      if (!pid) return undefined;
      try {
        const status = await readFile(`/proc/${pid}/status`, 'utf8');
        const kb = /VmRSS:\s+(\d+) kB/.exec(status)?.[1];
        return kb ? Number(kb) * 1024 : undefined;
      } catch {
        return undefined;
      }
    },
    async close(): Promise<void> {
      const running = child;
      if (!running) return;
      child = undefined;
      handshake = undefined;
      running.stdin.write('Q');
      running.stdin.end();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          running.kill('SIGKILL');
          resolve();
        }, 2_000);
        running.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}

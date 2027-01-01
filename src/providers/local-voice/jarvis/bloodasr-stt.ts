// The ear we measured, behind the interface the whisper recogniser already had.
//
// stt.ts and stt-worker.mjs both call `transcribe(samples) -> { text, ms }` on an object
// that reports how long it took to load and how much it has decoded. This is that same
// surface over BloodASR: the samples go to a 16 kHz mono WAV in the temp directory, the
// language binary reads it, and the words come back.
//
// Why replace whisper tiny here rather than tune it: on the same 12.03 s Arabic clip,
// tiny returned 17 of 21 words wrong - not dialect spellings, but words that are not
// Arabic (التعالل, البرنامي, الصابعات) - while BloodASR returned the sentence. A faster
// recogniser whose text cannot be read is not a faster recogniser.
//
// What it costs, measured on the same clips: decode is slower (1.01 s against 0.63 s on
// that clip, single-threaded) and memory is a third of it (132 MB against 326 MB for the
// whole process). Both numbers are in docs/senses-contract.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeWav } from '../../senses/wav.ts';

export interface BloodAsrSttOptions {
  /** The per-language binary: bloodasr-ar-linux-x64, BloodASR.exe, ... */
  binary: string;
  /** The language the binary was built for. It cannot be changed at run time. */
  language?: string;
  /** Kept for symmetry with Whisper's options; unused by this engine. */
  numThreads?: number;
}

export class BloodAsrStt {
  /** Nothing is loaded at construction: the language pack is inside the binary. */
  loadMs = 0;
  decodeMs = 0;
  runs = 0;
  readonly language: string;
  readonly #binary: string;
  readonly #directory: string;

  constructor(options: BloodAsrSttOptions) {
    if (!existsSync(options.binary)) {
      throw new Error(
        `BloodASR is not installed: no binary at ${options.binary}. Set MUTE_BLOODASR_BIN to the per-language file.`,
      );
    }
    this.#binary = options.binary;
    this.language = options.language ?? 'ar';
    this.#directory = mkdtempSync(join(tmpdir(), 'mute-bloodasr-'));
  }

  /** Whether this engine can run here, in the words a caller can act on. */
  static available(binary: string | undefined): boolean {
    return Boolean(binary && existsSync(binary));
  }

  transcribe(samples: Float32Array): { text: string; ms: number } {
    const started = performance.now();
    const wav = join(this.#directory, `utterance-${this.runs}.wav`);
    writeFileSync(wav, encodeWav(samples, 16000));
    try {
      const text = execFileSync(this.#binary, [wav], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        timeout: 120_000,
      }).trim();
      const ms = performance.now() - started;
      this.decodeMs += ms;
      this.runs += 1;
      return { text, ms };
    } finally {
      rmSync(wav, { force: true });
    }
  }

  close(): void {
    rmSync(this.#directory, { recursive: true, force: true });
  }
}

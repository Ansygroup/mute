// Where the audio comes from.
//
// The loop does not care whether the frames arrive from a file, a pipe, or the
// Desktop client's microphone: it takes 16 kHz mono frames of one VAD window each.
// The real sources are listed here so the wiring has one place to look.
import { readWav, resample } from './wav.ts';

export interface MicSource {
  /** Yields frames of FRAME_SAMPLES samples at 16 kHz until the source ends. */
  frames(): AsyncGenerator<Float32Array>;
}

/** A recording, played back as if it were a microphone. Used by the benchmark. */
export class FileMic implements MicSource {
  private readonly samples: Float32Array;
  constructor(path: string) {
    const wave = readWav(path);
    this.samples = resample(wave.samples, wave.sampleRate, 16000);
  }
  async *frames(frameSamples = 512): AsyncGenerator<Float32Array> {
    for (let offset = 0; offset + frameSamples <= this.samples.length; offset += frameSamples)
      yield this.samples.subarray(offset, offset + frameSamples);
  }
}

/**
 * Any source, paced like a real microphone: one frame every 32 ms of wall time. The
 * file harness otherwise runs far faster than a person speaks, which hides the cadence
 * of live text and the cost of finalising a turn.
 */
export class RealtimeMic implements MicSource {
  private readonly source: MicSource;
  constructor(source: MicSource) {
    this.source = source;
  }
  async *frames(): AsyncGenerator<Float32Array> {
    const started = performance.now();
    let index = 0;
    for await (const frame of this.source.frames()) {
      index += 1;
      const due = started + index * 32;
      const wait = due - performance.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      yield frame;
    }
  }
}

/** Raw little-endian 16-bit PCM on stdin, at 16 kHz mono. */
export class PipeMic implements MicSource {
  private readonly stream: NodeJS.ReadableStream;
  constructor(stream: NodeJS.ReadableStream = process.stdin) {
    this.stream = stream;
  }
  async *frames(frameSamples = 512): AsyncGenerator<Float32Array> {
    let carry = Buffer.alloc(0);
    for await (const chunk of this.stream as AsyncIterable<Buffer>) {
      carry = Buffer.concat([carry, chunk]);
      const frameBytes = frameSamples * 2;
      while (carry.length >= frameBytes) {
        const frame = new Float32Array(frameSamples);
        for (let i = 0; i < frameSamples; i += 1) frame[i] = carry.readInt16LE(i * 2) / 32768;
        carry = carry.subarray(frameBytes);
        yield frame;
      }
    }
  }
}

/**
 * The two clients Mute already has, and what each needs to become a MicSource:
 * - desktop (Electron): the renderer's getUserMedia stream, sent over the existing
 *   IPC channel as Int16 frames; a 20-line preload bridge turns it into this shape.
 * - web: the existing voice recorder already captures 16 kHz mono; it needs to
 *   forward frames while recording instead of only on stop.
 * Both produce the same Int16 frames, so one adapter covers both.
 */
export function framesFromInt16(buffer: Int16Array, frameSamples = 512): Float32Array[] {
  const out: Float32Array[] = [];
  for (let offset = 0; offset + frameSamples <= buffer.length; offset += frameSamples) {
    const frame = new Float32Array(frameSamples);
    for (let i = 0; i < frameSamples; i += 1) frame[i] = buffer[offset + i]! / 32768;
    out.push(frame);
  }
  return out;
}

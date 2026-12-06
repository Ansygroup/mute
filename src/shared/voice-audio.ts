// Cutting a voice note down to the part where someone is speaking.
// Silence at both ends used to reach the recognizer as if it were speech.
// A note longer than the window the model reads lost its tail.
// The samples are trimmed here and split into overlapping windows.

export interface SilenceTrim {
  samples: Float32Array;
  /** False when the clip holds no speech worth recognizing. */
  heard: boolean;
}

export interface TrimOptions {
  /** Frame length for the energy measurement, in milliseconds. */
  frameMs?: number;
  /** A frame quieter than this counts as silence. -40 dB in linear terms. */
  threshold?: number;
  /** Speech shorter than this is a click, not a note. */
  minSpeechMs?: number;
  /** Quiet kept around the speech so no word is clipped. */
  paddingMs?: number;
}

export const trimDefaults = {
  frameMs: 20,
  threshold: 0.01,
  minSpeechMs: 200,
  paddingMs: 100,
} as const;

export const chunkDefaults = {
  windowMs: 30_000,
  overlapMs: 1_000,
  sampleRate: 16_000,
} as const;

function frameEnergy(samples: Float32Array, start: number, end: number): number {
  let sum = 0;
  for (let index = start; index < end; index += 1) sum += samples[index]! * samples[index]!;
  return Math.sqrt(sum / Math.max(1, end - start));
}

export function trimSilence(
  samples: Float32Array,
  sampleRate: number,
  options: TrimOptions = {},
): SilenceTrim {
  const frameMs = options.frameMs ?? trimDefaults.frameMs;
  const threshold = options.threshold ?? trimDefaults.threshold;
  const minSpeechMs = options.minSpeechMs ?? trimDefaults.minSpeechMs;
  const paddingMs = options.paddingMs ?? trimDefaults.paddingMs;
  const frame = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  if (!samples.length) return { samples, heard: false };

  let firstVoiced = -1;
  let lastVoiced = -1;
  let voicedFrames = 0;
  for (let start = 0; start < samples.length; start += frame) {
    const end = Math.min(samples.length, start + frame);
    if (frameEnergy(samples, start, end) < threshold) continue;
    voicedFrames += 1;
    if (firstVoiced < 0) firstVoiced = start;
    lastVoiced = end;
  }
  if (firstVoiced < 0 || voicedFrames * frameMs < minSpeechMs) {
    return { samples: samples.subarray(0, 0), heard: false };
  }
  const padding = Math.round((sampleRate * paddingMs) / 1000);
  const from = Math.max(0, firstVoiced - padding);
  const to = Math.min(samples.length, lastVoiced + padding);
  return { samples: samples.subarray(from, to), heard: true };
}

/**
 * Windows of at most one window length, each starting one step after the last.
 * A clip shorter than the window is returned as one piece, unchanged.
 */
export function speechChunks(
  samples: Float32Array,
  options: { windowMs?: number; overlapMs?: number; sampleRate?: number } = {},
): Float32Array[] {
  const windowMs = options.windowMs ?? chunkDefaults.windowMs;
  const overlapMs = options.overlapMs ?? chunkDefaults.overlapMs;
  const sampleRate = options.sampleRate ?? chunkDefaults.sampleRate;
  if (overlapMs < 0 || overlapMs >= windowMs) throw new Error('overlapMs must be smaller than windowMs');
  const window = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const overlap = Math.round((sampleRate * overlapMs) / 1000);
  const step = window - overlap;
  if (samples.length <= window) return samples.length ? [samples] : [];
  const chunks: Float32Array[] = [];
  for (let start = 0; start < samples.length; start += step) {
    const end = Math.min(samples.length, start + window);
    chunks.push(samples.subarray(start, end));
    if (end >= samples.length) break;
  }
  return chunks;
}

// Minimal WAV I/O for the voice loop prototype: 16-bit PCM in, mono float out.
import { readFileSync, writeFileSync } from 'node:fs';

export interface Wave {
  samples: Float32Array;
  sampleRate: number;
}

export function readWav(path: string): Wave {
  const bytes = readFileSync(path);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE')
    throw new Error(`${path} is not a WAV file`);
  let offset = 12;
  let channels = 1;
  let sampleRate = 16000;
  let bits = 16;
  let dataStart = -1;
  let dataLength = 0;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      channels = bytes.readUInt16LE(body + 2);
      sampleRate = bytes.readUInt32LE(body + 4);
      bits = bytes.readUInt16LE(body + 14);
    } else if (id === 'data') {
      dataStart = body;
      dataLength = Math.min(size, bytes.length - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (dataStart < 0) throw new Error(`${path} has no data chunk`);
  if (bits !== 16) throw new Error(`${path}: only 16-bit PCM is supported, got ${bits}`);
  const frames = Math.floor(dataLength / (2 * channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch += 1)
      sum += bytes.readInt16LE(dataStart + (i * channels + ch) * 2) / 32768;
    samples[i] = sum / channels;
  }
  return { samples, sampleRate };
}

export function writeWav(path: string, samples: Float32Array, sampleRate: number): void {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length * 2, 4);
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
  header.writeUInt32LE(samples.length * 2, 40);
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1)
    pcm.writeInt16LE(
      Math.max(-32768, Math.min(32767, Math.round((samples[i] ?? 0) * 32767))),
      i * 2,
    );
  writeFileSync(path, Buffer.concat([header, pcm]));
}

export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples;
  const ratio = to / from;
  const length = Math.max(1, Math.round(samples.length * ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const position = i / ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = samples[Math.min(index, samples.length - 1)] ?? 0;
    const b = samples[Math.min(index + 1, samples.length - 1)] ?? 0;
    out[i] = a + (b - a) * fraction;
  }
  return out;
}

/** Silence with a touch of room noise, so the VAD is not fed a digital zero. */
export function silence(ms: number, sampleRate: number, level = 0.0005): Float32Array {
  const out = new Float32Array(Math.round((ms / 1000) * sampleRate));
  for (let i = 0; i < out.length; i += 1) out[i] = (Math.random() * 2 - 1) * level;
  return out;
}

export function concat(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * BloodASR, as the ear.
 *
 * One self-contained binary per language: it takes a 16 kHz mono WAV and writes the
 * words to stdout. The language pack is inside the binary, so nothing is fetched at
 * run time and the same file works with the network unplugged - which is the property
 * that makes it usable as the ear of a product that is supposed to work offline.
 *
 * It replaces Whisper tiny int8 behind the same contract, on the strength of a
 * measurement rather than a preference: on the same 12.03 s Arabic clip Whisper
 * returned 17 of 21 words wrong, including words that are not Arabic, while this
 * returned the sentence.
 */
import { createHash } from 'node:crypto';
import { access, readFile, stat } from 'node:fs/promises';
import type {
  AudioPayload,
  Availability,
  BlobRef,
  HearRequest,
  Observation,
  Producer,
  ReadRequest,
  SenseCapability,
  SenseContext,
  SenseProvider,
  SenseResult,
  SenseSource,
  TextPayload,
} from '../../ports/senses.ts';
import { makeObservation } from './observation.ts';
import { loaderComplaint, ProcessFailedError, runToCompletion } from './process.ts';
import { readWavHeader } from './wav.ts';

const AUDIO_EXT = /\.(wav|mp3|m4a|ogg|flac|opus|aac)$/i;

/** A recording, which is the only thing this provider takes. */
function isAudio(source: SenseSource): boolean {
  return (
    source.type === 'file' &&
    (Boolean(source.mime?.startsWith('audio/')) || AUDIO_EXT.test(source.path))
  );
}

export interface BloodAsrOptions {
  /** Path to the per-language binary, e.g. bloodasr-ar-linux-x64 or BloodASR.exe. */
  readonly binary: string;
  readonly language: string;
  readonly version?: string;
  readonly device?: string;
  /** The digest of the language pack, when it is known, so the ear is pinned. */
  readonly modelSha256?: string;
}

interface Transcription {
  readonly text: string;
  readonly wallMs: number;
  readonly bytes: number;
  readonly peakRssMb?: number;
  readonly capturedAt: string;
  readonly sampleRate: number;
  readonly durationMs: number;
}

/** One run of the binary. Both providers below are this, shaped two ways. */
class BloodAsrBinary {
  constructor(readonly options: BloodAsrOptions) {}

  capability(id: string, kinds: SenseCapability['kinds']): SenseCapability {
    return {
      id,
      kinds,
      sources: ['file'],
      platforms: ['windows', 'linux'],
      needs: ['language-pack'],
      transport: 'cli',
      ordinaryCost: { wallMs: 270, peakRssMb: 12 },
    };
  }

  async probe(): Promise<Availability> {
    if (!['win32', 'linux'].includes(process.platform)) {
      return {
        ready: false,
        reason: `BloodASR ships for Windows and Linux, not ${process.platform}`,
      };
    }
    try {
      await access(this.options.binary);
    } catch {
      return { ready: false, reason: `no BloodASR binary at ${this.options.binary}` };
    }
    const complaint = await loaderComplaint(this.options.binary);
    return complaint ? { ready: false, reason: complaint } : { ready: true };
  }

  producer(): Producer {
    return {
      provider: 'bloodasr',
      transport: 'cli',
      model: `tinyasr:${this.options.language}`,
      ...(this.options.version ? { version: this.options.version } : {}),
      ...(this.options.modelSha256 ? { modelSha256: this.options.modelSha256 } : {}),
      ...(this.options.device ? { device: this.options.device } : {}),
    };
  }

  async transcribe(path: string, context: SenseContext): Promise<Transcription> {
    const info = await stat(path);
    const bytes = await readFile(path);
    const wav = readWavHeader(bytes);
    const result = await runToCompletion(this.options.binary, [path], {
      cwd: context.cwd,
      timeoutMs: context.timeoutMs ?? 120_000,
    });
    if (result.code !== 0) throw new ProcessFailedError(this.options.binary, result);
    return {
      text: result.stdout.trim(),
      wallMs: result.wallMs,
      bytes: bytes.length,
      ...(result.peakRssMb ? { peakRssMb: result.peakRssMb } : {}),
      capturedAt: new Date(info.mtimeMs).toISOString(),
      sampleRate: wav.sampleRate,
      durationMs: wav.durationMs,
    };
  }
}

/** Reading an audio file gives its words. */
export class BloodAsrReader implements SenseProvider<ReadRequest, TextPayload> {
  readonly #engine: BloodAsrBinary;

  constructor(options: BloodAsrOptions) {
    this.#engine = new BloodAsrBinary(options);
  }

  capability(): SenseCapability {
    return this.#engine.capability('bloodasr', ['text']);
  }

  probe(): Promise<Availability> {
    return this.#engine.probe();
  }

  accepts(source: SenseSource): boolean {
    return isAudio(source);
  }

  async run(request: ReadRequest, context: SenseContext): Promise<SenseResult<TextPayload>> {
    if (request.source.type !== 'file')
      throw new Error('BloodASR reads recordings from files; this is not one');
    const heard = await this.#engine.transcribe(request.source.path, context);
    const observation: Observation<TextPayload> = makeObservation({
      kind: 'text',
      payload: { kind: 'text', text: heard.text, language: this.#engine.options.language },
      source: { type: 'file', path: request.source.path, mime: 'audio/wav' },
      producer: this.#engine.producer(),
      capturedAt: heard.capturedAt,
      cost: {
        wallMs: heard.wallMs,
        bytes: heard.bytes,
        ...(heard.peakRssMb !== undefined ? { peakRssMb: heard.peakRssMb } : {}),
      },
    });
    return { observations: [observation], cost: observation.cost };
  }
}

/** Hearing a recording gives the sound and its words, as one observation. */
export class BloodAsrEar implements SenseProvider<HearRequest, AudioPayload> {
  readonly #engine: BloodAsrBinary;

  constructor(options: BloodAsrOptions) {
    this.#engine = new BloodAsrBinary(options);
  }

  capability(): SenseCapability {
    return this.#engine.capability('bloodasr-audio', ['audio']);
  }

  probe(): Promise<Availability> {
    return this.#engine.probe();
  }

  accepts(source: SenseSource): boolean {
    return isAudio(source);
  }

  async run(request: HearRequest, context: SenseContext): Promise<SenseResult<AudioPayload>> {
    if (request.source.type !== 'file')
      throw new Error('BloodASR hears files; live capture is a different provider');
    const path = request.source.path;
    const heard = await this.#engine.transcribe(path, context);
    const bytes = await readFile(path);
    const audio: BlobRef = {
      uri: `file://${path}`,
      mime: 'audio/wav',
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    const transcript: Observation<TextPayload> = makeObservation({
      kind: 'text',
      payload: { kind: 'text', text: heard.text, language: this.#engine.options.language },
      source: { type: 'file', path, mime: 'audio/wav' },
      producer: this.#engine.producer(),
      capturedAt: heard.capturedAt,
      cost: { wallMs: heard.wallMs, bytes: heard.bytes },
    });
    const observation: Observation<AudioPayload> = makeObservation({
      kind: 'audio',
      payload: {
        kind: 'audio',
        audio,
        sampleRate: heard.sampleRate,
        durationMs: heard.durationMs,
        transcript,
      },
      source: { type: 'file', path, mime: 'audio/wav' },
      producer: this.#engine.producer(),
      capturedAt: heard.capturedAt,
      cost: {
        wallMs: heard.wallMs,
        bytes: heard.bytes,
        ...(heard.peakRssMb !== undefined ? { peakRssMb: heard.peakRssMb } : {}),
      },
    });
    return { observations: [observation], cost: observation.cost };
  }
}

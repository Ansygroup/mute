import type { SpeechVoice } from '../shared/speech.ts';

export class SpeechProviderError extends Error {
  readonly statusCode = 400;
}

export class NoSpeechHeardError extends SpeechProviderError {
  constructor() {
    super('No speech was heard in that audio.');
  }
}

export interface SpeechSynthesisOptions {
  voice?: string;
}

export interface TranscriptionOptions {
  /** The language to read the audio in, when the provider can be told. */
  language?: string;
}

export interface GeneratedAudio {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
}
/**
 * One piece of spoken audio. A streaming provider yields one per sentence, so a
 * player can start on the first while the rest is still being made.
 */
export interface SpeechStreamChunk {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
}

/**
 * Whether this build can hear, as a claim about a result rather than about a setting.
 *
 * `ready` is the model on disk and the engine answering, `needs-model` is a build that will hear
 * once its recogniser has been fetched (not a failure: it is the state that asks for the download),
 * `unavailable` is a build with nothing to transcribe with, and `unknown` is a state nobody read.
 * The last one exists because the other three are answers a screen acts on, and a disk that could
 * not be read is not one of them.
 */
export type TranscriptionReadiness = 'ready' | 'needs-model' | 'unavailable' | 'unknown';

export interface SpeechProvider {
  id: string;
  configured: boolean;
  transcriptionConfigured?: boolean;
  /**
   * Whether input would be transcribed by something other than the on-device recogniser.
   *
   * `transcriptionConfigured` answers "can this build hear at all", and it counts the local
   * recogniser, so it is true on a machine whose model was never downloaded. This one answers
   * "will a provider that needs no download do the work". On a keyless install with the default
   * voice it is false, which is the answer `POST /api/speech/prepare` needs before it decides
   * there is nothing to prepare.
   */
  /** A transcriber that needs no local preparation: a cloud provider with a key already saved. */
  remoteTranscriptionConfigured: boolean;
  /**
   * The same question `transcriptionConfigured` asks, answered from what came back rather than from
   * what was written: a configured transcriber is a transcriber this build has, not one whose model
   * is on this machine. Absent on a provider that cannot tell the two apart.
   */
  transcriptionReadiness?(): Promise<TranscriptionReadiness>;
  voices?: readonly SpeechVoice[];
  defaultVoice?: string;
  refreshVoices?(signal?: AbortSignal, force?: boolean): Promise<void>;
  synthesize(
    text: string,
    signal?: AbortSignal,
    report?: (usage: ProviderUsageEvent) => void,
    options?: SpeechSynthesisOptions,
  ): Promise<GeneratedAudio>;
  /** Optional: the same text as `synthesize`, produced one sentence at a time. */
  synthesizeStream?(
    text: string,
    signal?: AbortSignal,
    report?: (usage: ProviderUsageEvent) => void,
    options?: SpeechSynthesisOptions,
  ): AsyncIterable<SpeechStreamChunk>;
  transcribe?(
    audio: {
      bytes: Uint8Array;
      mimeType: string;
      name: string;
    },
    signal?: AbortSignal,
    report?: (usage: ProviderUsageEvent) => void,
    options?: TranscriptionOptions,
  ): Promise<string>;
}
import type { ProviderUsageEvent } from './provider-usage.ts';

export interface LocalSpeechControls {
  prepare(signal?: AbortSignal): Promise<void>;
  prepareTranscription(signal?: AbortSignal): Promise<void>;
  /**
   * Whether this build can hear, asked of the engine and the disk instead of the settings.
   * `transcriptionConfigured` answers "is there a transcriber"; this answers "is it here".
   */
  transcriptionReadiness?(): Promise<TranscriptionReadiness>;
  status(): { state: 'not_downloaded' | 'downloading' | 'ready' | 'failed'; progress?: number };
  transcriptionStatus(): {
    state: 'not_downloaded' | 'downloading' | 'ready' | 'failed';
    progress?: number;
  };
  /**
   * The second voice a reply can use, when this build has one: the English voice downloads
   * on its own, and a person deciding whether to use it should see that download rather
   * than discover it in the middle of a reply.
   */
  englishStatus?(): {
    state: 'not_downloaded' | 'downloading' | 'ready' | 'failed';
    progress?: number;
  };
  close(): Promise<void>;
}

// The local Arabic voice as a speech provider: no key, no network after the
// Model files are on disk, and the default voice for a reply.
//
// The model files are downloaded and verified on first use (see models.ts), so
// The install needs no manual step. A download or checksum failure is loud: it
// Never falls back to a paid voice, because that would turn a broken install
// Into someone's bill.

import {
  SpeechProviderError,
  type GeneratedAudio,
  type LocalSpeechControls,
  type SpeechProvider,
  type SpeechStreamChunk,
  type SpeechSynthesisOptions,
} from '../../ports/speech.ts';
import type { ProviderUsageEvent } from '../../ports/provider-usage.ts';
import { loadEngine, type LocalVoiceEngine } from './engine.ts';
import { modelDirectory } from './models.ts';

const VOICE_ID = 'local:ar-msa';

type State = 'not_downloaded' | 'downloading' | 'ready' | 'failed';

export interface LocalVoiceOptions {
  directory?: string;
  /** Transcription stays with the local speech provider; this voice only speaks. */
  transcription?: SpeechProvider & Partial<LocalSpeechControls>;
}

export function createLocalVoice(options: LocalVoiceOptions = {}): SpeechProvider &
  LocalSpeechControls & {
    synthesizeStream(
      text: string,
      signal?: AbortSignal,
      options?: SpeechSynthesisOptions,
    ): AsyncGenerator<SpeechStreamChunk>;
  } {
  const directory = options.directory ?? modelDirectory();
  let engine: LocalVoiceEngine | undefined;
  let state: State = 'not_downloaded';
  let progress: number | undefined;
  let failure: Error | undefined;
  let loading: Promise<LocalVoiceEngine> | undefined;

  async function ready(signal?: AbortSignal): Promise<LocalVoiceEngine> {
    signal?.throwIfAborted();
    if (engine) return engine;
    loading ??= (async () => {
      state = 'downloading';
      progress = 0;
      try {
        const loaded = await loadEngine({
          directory,
          onProgress: (value) => {
            progress = value;
          },
        }).catch((error: unknown) => {
          // Owner-side only: the reason the voice did not load.
          console.error('[local-voice] the voice did not load:', error);
          throw error;
        });
        engine = loaded;
        state = 'ready';
        progress = undefined;
        return loaded;
      } catch (error) {
        state = 'failed';
        progress = undefined;
        failure = error instanceof Error ? error : new Error(String(error));
        throw failure;
      } finally {
        loading = undefined;
      }
    })();
    return loading;
  }

  async function* stream(
    text: string,
    signal?: AbortSignal,
    _report?: (usage: ProviderUsageEvent) => void,
    _options?: SpeechSynthesisOptions,
  ): AsyncGenerator<SpeechStreamChunk> {
    let audio: LocalVoiceEngine;
    try {
      audio = await ready(signal);
    } catch {
      signal?.throwIfAborted();
      // The detail stays owner-side: status().lastError and the log. What a
      // Caller sees never names a model, a runtime or a file.
      throw new SpeechProviderError(
        'The voice is not ready yet. Try again in a moment, or choose another voice.',
      );
    }
    for await (const chunk of audio.stream(text, signal)) {
      yield { bytes: chunk.wav, mimeType: 'audio/wav', fileName: 'speech.wav' };
    }
  }

  return {
    id: 'local',
    get configured() {
      return true;
    },
    get transcriptionConfigured() {
      return options.transcription?.transcriptionConfigured ?? false;
    },
    get voices() {
      return [
        {
          id: VOICE_ID,
          name: 'Standard Arabic',
          description: 'On this machine, no key needed',
          engine: 'Local' as const,
          language: 'ar',
          source: 'local' as const,
        },
        ...(options.transcription?.configured ? (options.transcription.voices ?? []) : []),
      ];
    },
    get defaultVoice() {
      return VOICE_ID;
    },
    async synthesize(
      text: string,
      signal?: AbortSignal,
      report?: (usage: ProviderUsageEvent) => void,
      synthesis?: SpeechSynthesisOptions,
    ): Promise<GeneratedAudio> {
      let bytes: Buffer | undefined;
      for await (const chunk of stream(text, signal, report, synthesis))
        bytes = bytes ? Buffer.concat([bytes, chunk.bytes.subarray(44)]) : chunk.bytes;
      if (!bytes || bytes.length <= 44)
        throw new SpeechProviderError('There was nothing in that reply to say.');
      return { bytes, mimeType: 'audio/wav', fileName: 'speech.wav' };
    },
    synthesizeStream: stream,
    prepare: async (signal?: AbortSignal) => {
      try {
        await ready(signal);
      } catch {
        signal?.throwIfAborted();
        throw new SpeechProviderError(
          'The voice could not be prepared. Check the connection and try again.',
        );
      }
    },
    async prepareTranscription(signal) {
      await options.transcription?.prepareTranscription?.(signal);
    },
    status() {
      return { state, ...(progress === undefined ? {} : { progress }) };
    },
    transcriptionStatus() {
      return options.transcription?.transcriptionStatus?.() ?? { state: 'not_downloaded' as const };
    },
    async close() {
      await engine?.close();
      engine = undefined;
      state = 'not_downloaded';
    },
    get lastError() {
      return failure;
    },
  } as SpeechProvider &
    LocalSpeechControls & {
      synthesizeStream(
        text: string,
        signal?: AbortSignal,
        options?: SpeechSynthesisOptions,
      ): AsyncGenerator<SpeechStreamChunk>;
    };
}

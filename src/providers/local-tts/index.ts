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
import { loadEngine, speechChunks, type LocalVoiceEngine } from './engine.ts';
import { englishDirectory, loadEnglishVoice, speaksEnglish, type EnglishVoice } from './english.ts';
import { modelDirectory } from './models.ts';

const VOICE_ID = 'local:ar-msa';
const ENGLISH_VOICE_ID = 'local:en-us';

type State = 'not_downloaded' | 'downloading' | 'ready' | 'failed';

export interface LocalVoiceOptions {
  directory?: string;
  /** Transcription stays with the local speech provider; this voice only speaks. */
  transcription?: SpeechProvider & Partial<LocalSpeechControls>;
}

/*
 * Which voice says one piece of a reply. The owner's choice comes first: `voice` is what the caller
 * passes when a person picked a voice in the settings, and ignoring it made the picker do nothing -
 * Standard Arabic read a mixed reply's English sentences in a second voice, and picking English
 * produced the same audio as picking Arabic. The script decides only when nobody chose, which is the
 * default path.
 */
export function voiceFor(piece: string, options?: SpeechSynthesisOptions): 'arabic' | 'english' {
  if (options?.voice === ENGLISH_VOICE_ID) return 'english';
  if (options?.voice === VOICE_ID) return 'arabic';
  return speaksEnglish(piece) ? 'english' : 'arabic';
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
  let english: EnglishVoice | undefined;
  let englishLoading: Promise<EnglishVoice> | undefined;
  let englishState: State = 'not_downloaded';
  let englishProgress: number | undefined;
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

  /**
   * The English voice, fetched the first time a reply has an English sentence in it. It is
   * not prepared at startup: it is 41 MB, and a reply that never leaves Arabic should not
   * pay for it. A failure is loud, never a quiet switch to a paid voice.
   */
  async function englishReady(signal?: AbortSignal): Promise<EnglishVoice> {
    signal?.throwIfAborted();
    if (english) return english;
    englishState = 'downloading';
    englishProgress = 0;
    englishLoading ??= loadEnglishVoice({
      directory: englishDirectory(directory),
      onProgress: (value) => {
        englishProgress = value;
      },
    })
      .then((loaded) => {
        english = loaded;
        englishState = 'ready';
        englishProgress = undefined;
        return loaded;
      })
      .catch((error: unknown) => {
        englishState = 'failed';
        englishProgress = undefined;
        console.error('[local-voice] the English voice did not load:', error);
        throw error;
      })
      .finally(() => {
        englishLoading = undefined;
      });
    return englishLoading;
  }

  async function* stream(
    text: string,
    signal?: AbortSignal,
    _report?: (usage: ProviderUsageEvent) => void,
    options?: SpeechSynthesisOptions,
  ): AsyncGenerator<SpeechStreamChunk> {
    /*
     * The owner's choice comes first. `SpeechSynthesisOptions.voice` is what the caller passes when
     * a person picked a voice in the settings, and it used to be ignored here - so picking Standard
     * Arabic read the English sentences of a mixed reply in a second voice, and picking English
     * produced the same audio as picking Arabic. A picker that does nothing is worse than no
     * picker: it looks like a setting and it is not one.
     *
     * The script decides only when there is no choice to honour, which is the default path: one
     * reply can hold both languages, and then the listener hears each in the voice that can say it.
     */
    for (const piece of speechChunks(text)) {
      signal?.throwIfAborted();
      if (voiceFor(piece, options) === 'english') {
        const voice = await englishReady(signal);
        yield {
          bytes: await voice.say(piece, signal),
          mimeType: 'audio/wav',
          fileName: 'speech.wav',
        };
        continue;
      }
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
      for await (const chunk of audio.stream(piece, signal)) {
        yield { bytes: chunk.wav, mimeType: 'audio/wav', fileName: 'speech.wav' };
      }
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
    /* This provider speaks; the transcriber it may wrap is the caller's, and it is the local one. */
    remoteTranscriptionConfigured: false,
    get voices() {
      return [
        {
          id: VOICE_ID,
          name: 'Standard Arabic',
          description: 'On this machine, 42 MB once, no key needed',
          engine: 'Local' as const,
          language: 'ar',
          source: 'local' as const,
        },
        {
          id: ENGLISH_VOICE_ID,
          name: 'English (United States)',
          description: 'On this machine, 41 MB once, no key needed',
          engine: 'Local' as const,
          language: 'en',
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
    englishStatus() {
      return {
        state: englishState,
        ...(englishProgress === undefined ? {} : { progress: englishProgress }),
      };
    },
    async close() {
      await engine?.close();
      await english?.close();
      engine = undefined;
      english = undefined;
      state = 'not_downloaded';
      englishState = 'not_downloaded';
      englishProgress = undefined;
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

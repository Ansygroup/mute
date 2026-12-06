/**
 * Timing for the live translator mode.
 *
 * Every translation and every piece of speech writes one JSON line to the local log, so
 * a slow turn can be read from the log instead of guessed at from a recording. Each line
 * carries times, the engine and the voice, and never the words.
 */

import { errorCode } from '../shared/error-code.ts';
import type { SpeechProvider } from '../ports/speech.ts';
import { engineFor, type TranslationEngine, type Translator } from '../ports/translator.ts';

export interface TranslateLogLine {
  event: 'translate';
  engine: TranslationEngine;
  model?: string;
  from: string;
  to: string;
  translate_ms: number;
  ok: boolean;
  error_code?: string;
}

export interface SpeechLogLine {
  event: 'tts';
  provider: string;
  voice?: string;
  tts_ms: number;
  ok: boolean;
  error_code?: string;
}

export type VoiceLogLine = TranslateLogLine | SpeechLogLine;
export type VoiceLog = (line: VoiceLogLine) => void;

/** The line lands on stdout, which is where the rest of the app's structured events go. */
export const logToStdout: VoiceLog = (line) => console.info(JSON.stringify(line));

/**
 * A short code for a failed call: the provider's own status first, so a rate limit reads
 * as 429 and not as a generic error, then the abort, then the socket's error code.
 */
export function failureCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const value = error as {
      name?: string;
      code?: unknown;
      status?: unknown;
      statusCode?: unknown;
      message?: string;
    };
    if (value.name === 'AbortError') return 'aborted';
    if (value.name === 'TimeoutError') return 'timeout';
    const status = typeof value.status === 'number' ? value.status : value.statusCode;
    if (typeof status === 'number') return String(status);
    if (/timeout|timed out/i.test(value.message ?? '')) return 'timeout';
  }
  return errorCode(error) ?? 'unknown';
}

const elapsed = (since: number) => Math.round(performance.now() - since);

/** Times each translation and logs it, then hands the result back untouched. */
export function withTranslateTiming(
  translator: Translator,
  log: VoiceLog = logToStdout,
): Translator {
  return {
    async translate(request, signal) {
      const started = performance.now();
      try {
        const result = await translator.translate(request, signal);
        log({
          event: 'translate',
          engine: result.engine,
          model: result.model || undefined,
          from: result.from,
          to: result.to,
          translate_ms: elapsed(started),
          ok: true,
        });
        return result;
      } catch (error) {
        log({
          event: 'translate',
          engine: engineFor(request.from, request.to),
          from: request.from,
          to: request.to,
          translate_ms: elapsed(started),
          ok: false,
          error_code: failureCode(error),
        });
        throw error;
      }
    },
  };
}

/**
 * Times speech. A streaming provider makes one chunk per sentence, so each chunk is
 * timed from the one before it: that is the wait the listener actually feels.
 */
export function withSpeechTiming(
  provider: SpeechProvider,
  log: VoiceLog = logToStdout,
): SpeechProvider {
  const timed: SpeechProvider = {
    ...provider,
    async synthesize(text, signal, report, options) {
      const started = performance.now();
      try {
        const audio = await provider.synthesize(text, signal, report, options);
        log({
          event: 'tts',
          provider: provider.id,
          voice: options?.voice ?? provider.defaultVoice,
          tts_ms: elapsed(started),
          ok: true,
        });
        return audio;
      } catch (error) {
        log({
          event: 'tts',
          provider: provider.id,
          voice: options?.voice ?? provider.defaultVoice,
          tts_ms: elapsed(started),
          ok: false,
          error_code: failureCode(error),
        });
        throw error;
      }
    },
  };
  const stream = provider.synthesizeStream;
  if (stream) {
    timed.synthesizeStream = async function* (text, signal, report, options) {
      let last = performance.now();
      const voice = options?.voice ?? provider.defaultVoice;
      try {
        for await (const chunk of stream.call(provider, text, signal, report, options)) {
          log({ event: 'tts', provider: provider.id, voice, tts_ms: elapsed(last), ok: true });
          last = performance.now();
          yield chunk;
        }
      } catch (error) {
        log({
          event: 'tts',
          provider: provider.id,
          voice,
          tts_ms: elapsed(last),
          ok: false,
          error_code: failureCode(error),
        });
        throw error;
      }
    };
  }
  return timed;
}

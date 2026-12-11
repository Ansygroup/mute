/**
 * Translation for the live translator mode.
 *
 * One direction at a time: the owner speaks and the client hears the other language,
 * or the client speaks and the owner hears Arabic. The engine follows the direction,
 * because the two directions measured very differently. A local translation model reads
 * English well and mangles colloquial Arabic, so Arabic speech goes through the model
 * that runs the conversation instead. Each path reports its own wall time, so the timing
 * log can say where the delay went.
 */

export type TranslationEngine = 'local' | 'model';

export interface TranslationRequest {
  /** What was said, as the transcription produced it. */
  text: string;
  /** Language of `text`, or 'auto' to let the engine read it. */
  from: string;
  /** Language the listener hears. */
  to: string;
  /** Earlier lines of this session, oldest first, so names and terms stay consistent. */
  context?: string[];
}

export interface TranslationResult {
  /** The translated line. Empty when the engine produced nothing usable. */
  text: string;
  /** The language the source was read as; differs from `from` when that was 'auto'. */
  from: string;
  to: string;
  /** Which engine answered, for the timing log. */
  engine: TranslationEngine;
  /** The model that produced it, for the timing log. */
  model: string;
  /** Wall time of the translation itself, in milliseconds. */
  ms: number;
  /**
   * True when the engine dropped a value the line carried, so the line is the source text
   * rather than a translation that would have said a different price or date.
   */
  valuesDropped?: boolean;
}

export interface Translator {
  translate(request: TranslationRequest, signal?: AbortSignal): Promise<TranslationResult>;
}

/**
 * Which engine answers for a direction.
 *
 * Measured on twenty written lines: the local model averaged 258 ms and read English
 * into Arabic well, while its Arabic into English was wrong or garbled on eight of ten
 * lines because it is trained on formal Arabic and the owner speaks colloquial. So
 * Arabic speech takes the chat model and everything else takes the local one.
 */
export function engineFor(from: string, to: string): TranslationEngine {
  const source = from.toLowerCase();
  // With no language given, the source is still unknown, so take the engine that reads both.
  if (source === 'auto') return 'model';
  return source.startsWith('ar') && !to.toLowerCase().startsWith('ar') ? 'model' : 'local';
}

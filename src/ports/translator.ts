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
}

/** What one engine answered: the line and the model that produced it. */
export interface TranslationEngineResult {
  text: string;
  /** The model that produced it, for the log line. */
  model: string;
}

export type TranslationEngineRun = (
  request: TranslationRequest,
  signal?: AbortSignal,
) => Promise<TranslationEngineResult>;

export interface TranslationEngines {
  /** The model that runs on this machine. */
  local: TranslationEngineRun;
  /** The model that runs the conversation, which is the one that reads colloquial Arabic. */
  chat: TranslationEngineRun;
}

export interface Translator {
  translate(request: TranslationRequest, signal?: AbortSignal): Promise<TranslationResult>;
}

/**
 * Which engine answers for a direction.
 *
 * The local model reads English into Arabic well and mangles colloquial Arabic, because
 * it is trained on formal Arabic and the owner speaks colloquial. So Arabic speech takes
 * the chat model and everything else takes the local one.
 */
export function engineFor(from: string, to: string): TranslationEngine {
  const source = from.toLowerCase();
  // With no language given, the source is still unknown, so take the engine that reads both.
  if (source === 'auto') return 'model';
  return source.startsWith('ar') && !to.toLowerCase().startsWith('ar') ? 'model' : 'local';
}

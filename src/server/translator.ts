/**
 * The translator the live mode calls.
 *
 * It asks `engineFor` which engine answers this direction, hands the request to that
 * engine, and reports how long the engine took. The timing it reports is what the log line
 * carries, so the two directions can be compared from real use.
 */

import {
  engineFor,
  type TranslationEngine,
  type TranslationRequest,
  type TranslationResult,
  type Translator,
} from '../ports/translator.ts';

export interface TranslationEngineResult {
  /** The translated line. */
  text: string;
  /** The model that produced it, for the log line. */
  model: string;
  /** What the request cost, when the engine reports it, so a line's price is a number. */
  promptTokens?: number;
  completionTokens?: number;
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
  /**
   * Whether the local model was trained for this pair. A pair it never learned takes the chain,
   * because a model asked for a direction it does not know answers fluently and wrongly.
   */
  supportsLocal?: (request: TranslationRequest) => boolean;
}

export function createTranslator(engines: TranslationEngines): Translator {
  return {
    async translate(request, signal) {
      const wanted = engineFor(request.from, request.to);
      const engine: TranslationEngine =
        wanted === 'local' && (engines.supportsLocal?.(request) ?? true) ? 'local' : 'model';
      const started = performance.now();
      const run = await (engine === 'model' ? engines.chat : engines.local)(request, signal);
      const result: TranslationResult = {
        text: run.text,
        from: request.from,
        to: request.to,
        engine,
        model: run.model,
        ms: Math.round(performance.now() - started),
      };
      return result;
    },
  };
}

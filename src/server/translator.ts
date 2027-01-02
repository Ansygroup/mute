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
import { digitsForNumberWords } from './number-words.ts';
import { protectValues, restoreValues } from './translate-values.ts';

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
      // Nothing that says the local engine was trained for this pair takes the chain. The chain
      // translates any pair; a specialist asked for one it never learned answers fluently and
      // wrongly, and the listener cannot tell. The default used to be the other way round, so a
      // caller that wired a specialist engine and no support check got that wrong answer with
      // nothing on screen to show it.
      const engine: TranslationEngine =
        wanted === 'local' && (engines.supportsLocal?.(request) ?? false) ? 'local' : 'model';
      const started = performance.now();
      // A number said as words is written as digits first, so "two thousand and nineteen" is not
      // Left for the engine to read as two numbers.
      const said = digitsForNumberWords(request.text);
      // A price, a date or a number is masked before the line is translated and put back after,
      // So the engine only sees words to translate and cannot change what the listener hears.
      const guard = protectValues(said);
      const asked = guard.values.length > 0 ? { ...request, text: guard.masked } : request;
      const run = await (engine === 'model' ? engines.chat : engines.local)(asked, signal);
      let text = run.text;
      let valuesDropped = false;
      if (guard.values.length > 0) {
        try {
          text = restoreValues(run.text, guard.values);
        } catch {
          // A line with a changed total is worse than a line left in the language it was said in,
          // So the source line is spoken and the log says the values were dropped.
          text = request.text;
          valuesDropped = true;
        }
      }
      const result: TranslationResult = {
        text,
        from: request.from,
        to: request.to,
        engine,
        model: run.model,
        ms: Math.round(performance.now() - started),
        valuesDropped,
      };
      return result;
    },
  };
}

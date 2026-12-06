/**
 * The translator the live mode calls.
 *
 * It asks `engineFor` which engine answers this direction, hands the request to that
 * engine, and reports how long the engine took. The timing it reports is what the log line
 * carries, so the two directions can be compared from real use.
 */

import {
  engineFor,
  type TranslationEngines,
  type TranslationRequest,
  type TranslationResult,
  type Translator,
} from '../ports/translator.ts';

export type {
  TranslationEngineResult,
  TranslationEngineRun,
  TranslationEngines,
} from '../ports/translator.ts';

export function createTranslator(engines: TranslationEngines): Translator {
  return {
    async translate(request, signal) {
      const engine = engineFor(request.from, request.to);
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

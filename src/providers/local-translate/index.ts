/**
 * The local English into Arabic translator as the translator port wants it: one function
 * that takes a request and answers with the Arabic line and the model's name.
 *
 * The model is loaded once per process, on first use, so the first sentence waits for the
 * files and every later one does not.
 */

import type { TranslationRequest } from '../../ports/translator.ts';
import type { TranslationEngineRun } from '../../server/translator.ts';
import { loadEngine, type LocalTranslationEngine, type LocalTranslationOptions } from './engine.ts';

export const LOCAL_TRANSLATION_MODEL = 'Xenova/opus-mt-en-ar';

export function localTranslationEngine(
  options: LocalTranslationOptions = {},
): TranslationEngineRun & { release(): Promise<void> } {
  let loading: Promise<LocalTranslationEngine> | undefined;
  const engine = () => (loading ??= loadEngine(options));
  const run = async (request: TranslationRequest) => ({
    text: await (await engine()).translate(request.text),
    model: LOCAL_TRANSLATION_MODEL,
  });
  return Object.assign(run, {
    async release() {
      if (loading) await (await loading).release();
    },
  });
}

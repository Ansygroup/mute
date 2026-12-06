/**
 * The local English into Arabic translator as the translator port wants it: one function
 * that takes a request and answers with the Arabic line and the model's name.
 *
 * The model is loaded once per process, on first use, so the first sentence waits for the
 * files and every later one does not. A startup warmup and a real translation share the same
 * load, so warming up is what makes the first real sentence cheap.
 */

import type { TranslationRequest } from '../../ports/translator.ts';
import type { TranslationEngineRun } from '../../server/translator.ts';
import { loadEngine, type LocalTranslationEngine, type LocalTranslationOptions } from './engine.ts';

export const LOCAL_TRANSLATION_MODEL = 'Xenova/opus-mt-en-ar';

/** A sentence of ours, not anyone's, used only to pay the model load. */
const WARMUP_SENTENCE = 'Good morning, the meeting starts at nine.';

const engines = new Map<string, Promise<LocalTranslationEngine>>();

/** One load per set of options: the warmup and the real translator must share it. */
function engineFor(options: LocalTranslationOptions): Promise<LocalTranslationEngine> {
  const key = JSON.stringify(options);
  let loading = engines.get(key);
  if (!loading) {
    loading = loadEngine(options);
    engines.set(key, loading);
  }
  return loading;
}

export function localTranslationEngine(
  options: LocalTranslationOptions = {},
): TranslationEngineRun & { release(): Promise<void> } {
  const engine = () => engineFor(options);
  const run = async (request: TranslationRequest) => ({
    text: await (await engine()).translate(request.text),
    model: LOCAL_TRANSLATION_MODEL,
  });
  return Object.assign(run, {
    async release() {
      const key = JSON.stringify(options);
      const loading = engines.get(key);
      if (!loading) return;
      engines.delete(key);
      await (await loading).release();
    },
  });
}

/**
 * Loads the model and translates one fixed sentence, so the first real line does not wait
 * for the load. The answer is thrown away; a failure belongs to the caller to log.
 */
export async function warmUpLocalTranslation(options: LocalTranslationOptions = {}): Promise<void> {
  const engine = await engineFor(options);
  await engine.translate(WARMUP_SENTENCE);
}

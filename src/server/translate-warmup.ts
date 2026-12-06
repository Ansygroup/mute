/**
 * Pays the local translation model's load at startup instead of on the first real line.
 *
 * The first English line of the day used to wait for the model files and the runtime, which
 * is five seconds of silence at exactly the wrong moment. Warming up translates a sentence of
 * ours in the background and throws the answer away. A failed warmup is logged and the app
 * carries on: the first real line then pays the load itself, as it did before.
 */

import { logFailure } from './failure-log.ts';
import { warmUpLocalTranslation } from '../providers/local-translate/index.ts';

export function startTranslateWarmup(
  warm: () => Promise<void> = warmUpLocalTranslation,
  log: (event: string, error: unknown) => void = logFailure,
): void {
  void warm().catch((error: unknown) => log('translate_warmup_failed', error));
}

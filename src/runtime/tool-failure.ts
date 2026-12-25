/**
 * What a failed tool call throws.
 *
 * The message is what the model reads, so it stays exactly the redacted sentence the tool wrapper
 * built. The code is what the failure IS, and it travels with the error rather than only inside
 * the sentence: `browser_target_changed` is the same wall whether the page said frame 3 or frame 9,
 * and anything that wants to count repeats has nothing stable to count without it.
 *
 * The code is only ever copied, never invented: an error with no code of its own leaves here with
 * no code, and a caller that switches on the message reads the same message it did before.
 */
import { errorCode } from '../shared/error-code.ts';

/**
 * The failure's own code, in either spelling Mute uses. Its browser actions carry lowercase snake
 * case (`browser_target_changed`, and the rest of `browser-errors.ts`); a provider or the platform
 * carries the uppercase one `errorCode` already reads.
 */
export function failureCode(error: unknown): string | undefined {
  const own = (error as { code?: unknown } | null | undefined)?.code;
  if (typeof own === 'string' && /^[a-z][a-z0-9_]{2,39}$/.test(own)) return own;
  return errorCode(error);
}

/** The error a failed tool call throws: the redacted sentence, and the code when there is one. */
export function toolFailure(message: string, cause: unknown): Error {
  const code = failureCode(cause);
  return Object.assign(new Error(message), code ? { code } : {});
}

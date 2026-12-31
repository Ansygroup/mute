import { claimsCompletion, repeatsShape } from '../shared/output-rules.ts';
import {
  MAX_EXTRA_ROUNDS,
  CANNOT_VERIFY_REPLY,
  verifyReply,
  type ToolResult,
} from './verify-reply.ts';

export class ReplyNotVerified extends Error {
  constructor(readonly feedback: string) {
    super(feedback);
    this.name = 'ReplyNotVerified';
  }
}

export const RECORD_LIMIT_CHARS = 65_536;

export function createReplyGate(
  maxExtraRounds = MAX_EXTRA_ROUNDS,
  initialRequestedLocale?: string,
) {
  const results: ToolResult[] = [];
  // The locale this turn's reply was requested in, when known. The gate is built
  // before the turn context is loaded, so callers set it once the detected reply
  // language is known; undefined clears it and the locale check fails open.
  let requestedLocale = initialRequestedLocale;
  let rounds = 0;
  let previous: string | undefined;
  /*
   * Two rules run before anything is sent, and both refuse rather than rewrite:
   * the model is told what is wrong and gets to say it again. A repeated shape
   * or a finished state with nothing behind it is a wrong answer, and only the
   * model knows what it meant.
   */
  const refusal = (text: string): string | undefined => {
    if (repeatsShape(previous, text))
      return 'This reply repeats the shape of the one before it. Say the same thing in a different shape.';
    if (claimsCompletion(text) && results.length === 0)
      return 'This reply says something is finished and this turn recorded no result to prove it. Run the step, then say it is done with what it produced.';
    return undefined;
  };
  return {
    setRequestedLocale(locale: string | undefined) {
      requestedLocale = locale;
    },
    record(tool: string, output: unknown) {
      if (output instanceof Uint8Array)
        output = new TextDecoder('utf-8', { fatal: false }).decode(
          output.subarray(0, RECORD_LIMIT_CHARS),
        );
      if (typeof output === 'string' && output.length > RECORD_LIMIT_CHARS)
        output = output.slice(0, RECORD_LIMIT_CHARS);
      results.push({ tool, output });
    },
    check(text: string, plain: boolean, retryable = false): string {
      if (!plain || !text.trim()) return text;
      /*
       * A refusal is only worth making when the model can say it again. On a
       * message that ends the turn there is no second attempt, and failing the
       * turn would cost the owner the answer entirely, so the rule lets it
       * through and the message stands as written.
       */
      const refused = refusal(text);
      if (refused && retryable) throw new ReplyNotVerified(refused);
      const result = verifyReply({
        toolResults: results,
        draft: text,
        ...(requestedLocale ? { requestedLocale } : {}),
        extraRoundsUsed: retryable ? rounds : maxExtraRounds,
        maxExtraRounds,
      });
      if (result.action === 'send') {
        previous = text;
        return text;
      }
      if (result.action === 'retry' && retryable) {
        rounds++;
        throw new ReplyNotVerified(result.feedback ?? 'The reply does not match the tool result.');
      }
      previous = result.replacementReply ?? CANNOT_VERIFY_REPLY;
      return previous;
    },
    get rounds() {
      return rounds;
    },
  };
}

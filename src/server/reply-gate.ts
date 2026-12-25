import { claimsCompletion, repeatsShape } from '../shared/output-rules.ts';
import {
  absentJobIsNotGreen,
  claimsVerification,
  renderContexts,
  unsourcedNumber,
  verifiedMeansCommand,
  verifierRefusal,
  type RecordedResult,
  type VerifiedSpan,
} from '../shared/turn-gates.ts';
import type { AnswerVerifier } from '../ports/answer-verifier.ts';
import { MAX_EXTRA_ROUNDS, CANNOT_VERIFY_REPLY, verifyReply } from './verify-reply.ts';

export class ReplyNotVerified extends Error {
  constructor(readonly feedback: string) {
    super(feedback);
    this.name = 'ReplyNotVerified';
  }
}

export const RECORD_LIMIT_CHARS = 65_536;

export function createReplyGate(maxExtraRounds = MAX_EXTRA_ROUNDS, verifier?: AnswerVerifier) {
  const results: RecordedResult[] = [];
  let rounds = 0;
  let previous: string | undefined;
  /*
   * Five rules run before anything is sent, and each refuses rather than rewrites:
   * the model is told what is wrong and gets to say it again. A repeated shape,
   * a finished state with nothing behind it, a job called green with no status,
   * a verification with no command, or a number the turn never produced is a
   * wrong answer, and only the model knows what it meant.
   */
  const refusal = async (text: string, question?: string): Promise<string | undefined> => {
    if (repeatsShape(previous, text))
      return 'This reply repeats the shape of the one before it. Say the same thing in a different shape.';
    if (claimsCompletion(text) && results.length === 0)
      return 'This reply says something is finished and this turn recorded no result to prove it. Run the step, then say it is done with what it produced.';
    const absent = absentJobIsNotGreen(text, results);
    if (absent) return absent;
    const verified = verifiedMeansCommand(text, results);
    if (verified) return verified;
    const number = unsourcedNumber(text, results);
    if (number) return number;
    /*
     * The row rule passed, so the sentence has a command behind it. It still has to be in the rows:
     * the verifier reads the sentence against them, and any span it cannot find refuses the word
     * verified. A verifier that was asked and did not answer is not a pass either.
     */
    if (!verifier || !claimsVerification(text)) return undefined;
    let spans: VerifiedSpan[];
    try {
      spans = await verifier.spans({
        contexts: renderContexts(results, text),
        answer: text,
        ...(question ? { question } : {}),
      });
    } catch {
      return 'The answer verifier could not be reached, so this reply cannot call anything verified. Say what you read and quote the row.';
    }
    return verifierRefusal(spans);
  };
  return {
    record(tool: string, output: unknown, command?: string) {
      if (output instanceof Uint8Array)
        output = new TextDecoder('utf-8', { fatal: false }).decode(
          output.subarray(0, RECORD_LIMIT_CHARS),
        );
      if (typeof output === 'string' && output.length > RECORD_LIMIT_CHARS)
        output = output.slice(0, RECORD_LIMIT_CHARS);
      results.push({ tool, output, command });
    },
    async check(
      text: string,
      plain: boolean,
      retryable = false,
      question?: string,
    ): Promise<string> {
      if (!plain || !text.trim()) return text;
      /*
       * A refusal is only worth making when the model can say it again. On a
       * message that ends the turn there is no second attempt, and failing the
       * turn would cost the owner the answer entirely, so the rule lets it
       * through and the message stands as written.
       */
      const refused = await refusal(text, question);
      if (refused && retryable) throw new ReplyNotVerified(refused);
      const result = verifyReply({
        toolResults: results,
        draft: text,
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

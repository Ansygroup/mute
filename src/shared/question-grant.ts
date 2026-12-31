import { argsDigest } from './args-digest.ts';

/*
 * A call the gate refused in a scheduled turn, kept so an answer to the question that followed it
 * can be bound to exactly that call and nothing else. The arguments are kept because an approval
 * matched on action and target alone would spend a person's yes on something they did not name.
 */
export interface BlockedCall {
  tool: string;
  target: string;
  args: Record<string, unknown>;
}

/*
 * What an answer to a question authorizes.
 *
 * `grant` is one call, named by the turn itself rather than inferred from the answer's words.
 * `none` is an answer that authorizes nothing - the turn still resumes, so the work is not lost,
 * and the retry meets the gate and asks again.
 * `again` is the second question with the same set of refused calls behind it: the person has
 * answered once and been asked the same thing again, so the turn stops rather than loop.
 */
export type QuestionGrant =
  { kind: 'grant'; call: BlockedCall } | { kind: 'none' } | { kind: 'again' };

/*
 * The set of refused calls, in a form two questions can be compared by.
 *
 * The separator is the ASCII unit separator, not a NUL. A NUL cannot occur in a tool name, a target
 * or a hex digest, which is why it was the first choice - but this string is stored in
 * `turns.question_grant_key`, a text column, and Postgres rejects a NUL in text with `invalid byte
 * sequence for encoding "UTF8": 0x00`. The eight decision cases never noticed because a NUL is a
 * perfectly good character in a JavaScript string; the first time the value reached a database it
 * failed. The unit separator is equally absent from all three fields and storable.
 */
export function blockedSignature(calls: readonly BlockedCall[]): string {
  return calls
    .map((call) => `${call.tool}\u001f${call.target}\u001f${argsDigest(call.args)}`)
    .sort()
    .join('\n');
}

export function questionGrant(input: {
  blocked: readonly BlockedCall[];
  previousSignature?: string | null;
}): QuestionGrant {
  const signature = blockedSignature(input.blocked);
  if (input.blocked.length > 0 && input.previousSignature === signature) return { kind: 'again' };
  if (input.blocked.length === 1) return { kind: 'grant', call: input.blocked[0] };
  return { kind: 'none' };
}

/*
 * What the person reads when the second question is the same as the first. It says what happened
 * and what to do next, and it does not blame the person for answering.
 */
export const questionAgainSentence =
  'I asked you the same question twice and still cannot tell which of two things you meant, so I stopped rather than guess. Ask me again and I will do one at a time.';

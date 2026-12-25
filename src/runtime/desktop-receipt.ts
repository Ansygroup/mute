/* The receipt on a desktop act: what the hand's own check said about whether the action landed.

   The hand verifies an element or query click by capturing a fresh frame after the action,
   comparing it against the target region and the action's expected effect, and asking a verifier.
   Its reply carries that as a verdict, and Mute's part is to read it and say it in one line, so the
   model stops spending a second call and a whole frame to learn what the receipt already knew.

   The reply's shape, as the hand builds it:

     { status: "verified",
       verdict: { confirmed | contradicted | uncertain: { reason: string } },
       elapsed_ms: number,
       observation_id: number,
       timings: { queued_ms, grounding_ms, execution_ms } }

   The verdict is externally tagged: one key naming the variant, whose value holds the reason. The
   client-managed twin of the same call is status "executed", the observation id from before the
   action, the same timings, and no verdict key at all. A second builder emits the verified object
   without timings, so status and verdict are the pair this file requires and timings are not read.

   Two rules hold the rest together.

   One: never infer from observation_id. On a verified reply it is the frame taken after the act; on
   an executed or unverified reply it is the observation the act was bound to, which is the frame
   from before it. Read as the result it would report the before picture as the answer, so this file
   does not read it at all.

   Two: a reply without a verdict is unknown, and the line says why. A click that did nothing is the
   most common failure in computer use, so an invented "changed" costs more than an honest "unknown"
   that sends the model back to look. Unknown and unchanged are different answers: only unknown is
   worth another look. */

import { desktopPayload } from './desktop-payload.ts';

export type ActOutcome = 'changed' | 'unchanged' | 'unknown';

export type ActReceipt = {
  /** What the hand's check said, in three answers rather than two. */
  outcome: ActOutcome;
  /** One line for the model: what happened, and what is worth doing next. */
  line: string;
};

type VerdictKind = 'confirmed' | 'contradicted' | 'uncertain';

function said(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The verdict a reply carries, or nothing when it carries none this file can name. */
function verdictOf(value: unknown): { kind: VerdictKind; reason?: string } | undefined {
  const verdict = object(value);
  if (!verdict) return undefined;
  const keys = Object.keys(verdict);
  // Externally tagged: exactly one key, naming the variant, and the reason inside it.
  if (keys.length !== 1) return undefined;
  const kind = keys[0];
  if (kind !== 'confirmed' && kind !== 'contradicted' && kind !== 'uncertain') return undefined;
  const reason = said(object(verdict[kind])?.reason);
  return { kind, ...(reason ? { reason } : {}) };
}

/** The one action key the model sent, which is how an unverified reply is explained. */
function actionOf(input: unknown): string | undefined {
  const action = object(object(input)?.action);
  if (!action) return undefined;
  const keys = Object.keys(action);
  return keys.length === 1 ? keys[0] : undefined;
}

function withReason(base: string, reason: string | undefined): string {
  return reason ? `${base} It said: ${reason}` : base;
}

const lookAgain = 'Look at the screen before doing anything else.';

/**
 * What an act's reply says happened, or nothing at all for the tools that are not acts.
 *
 * The input is read for the action's name only, so an unverified reply can say which kinds the hand
 * does not check rather than blaming the model for the hand's limit.
 */
export function actReceipt(name: string, input: unknown, result: unknown): ActReceipt | undefined {
  if (name !== 'desktop_act') return undefined;
  // The hand answers in the MCP envelope, so the payload is read out of it before anything else.
  // Read at the top level, every real act took the unknown branch while the verdict sat in the
  // Same result, and the model went back to look at a screen it had already been told about.
  const reply = desktopPayload(result);
  const status = said(reply.status);
  const verdict = verdictOf(reply.verdict);
  const action = actionOf(input);

  if (status === 'verified' && verdict) {
    if (verdict.kind === 'confirmed')
      return {
        outcome: 'changed',
        line: withReason('The hand checked the screen and the action landed.', verdict.reason),
      };
    if (verdict.kind === 'contradicted')
      return {
        outcome: 'unchanged',
        line: withReason(
          'The hand checked the screen and the action did not do what it was for. Saying the same thing again will not change that.',
          verdict.reason,
        ),
      };
    return {
      outcome: 'unknown',
      line: withReason('The hand looked and could not tell whether it landed.', verdict.reason),
    };
  }

  // No verdict, so the reply's own status is the whole answer: it got as far as applying the act
  // and stopped there. Key and text are named because the hand does not check them at all.
  if (status === 'executed' || status === 'applied_unverified')
    return {
      outcome: 'unknown',
      line:
        action === 'key' || action === 'text'
          ? `The hand applied it without checking, and it does not check key and text acts. ${lookAgain}`
          : `The hand applied it without checking whether it landed. ${lookAgain}`,
    };
  return {
    outcome: 'unknown',
    line: `The hand's reply did not say whether the action landed. ${lookAgain}`,
  };
}

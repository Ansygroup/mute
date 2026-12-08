/**
 * Does this reply claim that something was done?
 *
 * The owner read "Expense logged: 45 EGP ... Total spent so far: 45 EGP" from a turn that made
 * no tool call at all. Nothing was written and nothing said so, so the receipt was false. A
 * reply like that is worse than a refusal, because the owner stops carrying the task.
 *
 * This answers one question only: does the text assert a completed action. It never blocks or
 * rewrites an answer. The runtime compares the answer against what the tools actually did, and
 * a claim with no successful tool call behind it is marked, not edited.
 *
 * When in doubt it matches. A false positive costs one line of text; a false negative costs the
 * owner's trust in every answer.
 */

const CLAIM_VERBS = [
  'added',
  'archived',
  'booked',
  'cancelled',
  'canceled',
  'charged',
  'confirmed',
  'created',
  'deleted',
  'disabled',
  'downloaded',
  'enabled',
  'filed',
  'installed',
  'logged',
  'moved',
  'ordered',
  'organised',
  'organized',
  'paid',
  'posted',
  'published',
  'recorded',
  'removed',
  'renamed',
  'reserved',
  'saved',
  'scheduled',
  'sent',
  'set',
  'shared',
  'sorted',
  'starred',
  'updated',
  'uploaded',
  'wrote',
];

const verbPattern = new RegExp(`\\b(${CLAIM_VERBS.join('|')})\\b`, 'gi');

/** Words that turn the same verb into a plan, a question, a denial or a description. */
const NOT_A_CLAIM_BEFORE =
  /\b(to|will|would|should|could|can|may|might|if|unless|when|before|after|not|never|no|nothing|n't|unable|failed|cannot|without)\s*$/i;

/** Sentence openers that make the verb the owner's own speech or an instruction, not a report. */
const NOT_A_CLAIM_OPENER =
  /^\s*(?:[-*]\s*)?(?:`{1,3}|>)?\s*(?:to|how to|steps?|usage|example|command|run|use|call)\b/i;

function sentences(text: string) {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/** Every completed-action claim in the text, as the sentence that made it. */
export function claimedActions(text: string): string[] {
  const claims: string[] = [];
  for (const sentence of sentences(text)) {
    if (NOT_A_CLAIM_OPENER.test(sentence)) continue;
    verbPattern.lastIndex = 0;
    for (const match of sentence.matchAll(verbPattern)) {
      const before = sentence.slice(Math.max(0, (match.index ?? 0) - 40), match.index ?? 0);
      if (NOT_A_CLAIM_BEFORE.test(before)) continue;
      claims.push(sentence);
      break;
    }
  }
  return claims;
}

export type ToolOutcome = { name: string; ok: boolean };

/**
 * The judgement the runtime makes at the end of a turn: what the reply claimed, what the tools
 * actually did, and whether the claim is backed by anything.
 */
export function judgeReply(reply: string, toolCalls: readonly ToolOutcome[]) {
  const claims = reply ? claimedActions(reply) : [];
  const toolsRan = toolCalls.filter((call) => call.ok).length;
  return {
    claims,
    toolsRan,
    unverified: claims.length > 0 && toolsRan === 0,
  };
}

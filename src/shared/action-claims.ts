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
  for (const claim of transcriptClaims(text)) if (!claims.includes(claim)) claims.push(claim);
  return claims;
}

/**
 * A reply that shows a command and its output without having run anything.
 *
 * Measured 2026-12-19 on the live build: asked to run uname, whoami and pwd and to write a file,
 * the model answered with a full shell transcript ending "File /home/sandbox/mute-workspace-test.txt
 * now contains mute-ok". The turn log says asked=none: no tool was called, and the file did not
 * exist. The verb list above missed it because a transcript has no claim verb, only a prompt and
 * its output, and "contains" is not a verb of doing. So a transcript is read on its own shape.
 */
// A blockquote also starts with a bare ">", so only a dollar prompt and a host prompt count.
const PROMPT_LINE = /^\s*(?:\$\s+\S|[\w.-]+@[\w.-]+:[^\n]*[$#]\s+\S)/;

/** A path asserted to hold something, which is a claim about the filesystem, not about the model. */
const PATH_STATE =
  /(?:^|[\s"'`(])(?:~|\/|\.{1,2}\/)[\w./-]*[\w-]\s+(?:now\s+)?(?:contains|holds)\b/i;

/** Every line that reads as a shell transcript, and every path asserted to hold something. */
export function transcriptClaims(text: string): string[] {
  const claims: string[] = [];
  for (const line of text.split('\n')) if (PROMPT_LINE.test(line)) claims.push(line.trim());
  for (const sentence of sentences(text)) if (PATH_STATE.test(sentence)) claims.push(sentence);
  return claims;
}

/** Verbs that assert a file was put somewhere, used only to find the paths beside them. */
const WRITE_VERBS =
  /\b(?:wrote|written|writes?|saved|saves|created|creates|stored|stores|put|puts|contains|holds|saved to|written to)\b/i;

/** A path this text may name: an absolute one, in a charset that is safe to hand to a shell. */
const SAFE_PATH = /(?:^|[\s"'`(])(\/[\w./-]{2,})/g;

/**
 * Paths a reply claims to have written.
 *
 * The claim is checked against the workspace, so the charset is deliberately narrow: letters,
 * digits, dot, underscore, slash and hyphen. A path that carries anything else is not returned,
 * because it would be handed to a shell command and a model can put anything in a reply.
 */
export function writtenPaths(text: string): string[] {
  const paths: string[] = [];
  for (const sentence of sentences(text)) {
    if (NOT_A_CLAIM_OPENER.test(sentence) || /\bhow to\b/i.test(sentence)) continue;
    if (!WRITE_VERBS.test(sentence)) continue;
    for (const match of sentence.matchAll(SAFE_PATH)) {
      const path = match[1]!.replace(/[.-]+$/, '');
      if (path.length > 2 && !path.includes('..')) paths.push(path);
    }
  }
  return [...new Set(paths)];
}

/**
 * Words that turn the sentence into an admission rather than a report: the thing was not done.
 *
 * The sibling of a claim. A claim says it happened; an admission says it did not, and the runtime
 * uses it only when no tool call succeeded, so it is the turn's own account of why nothing
 * happened. It reads an admission and an action in the same sentence, because "I couldn't find
 * that in the notes" is an answer, not a failure to act.
 */
const ADMISSION =
  /\b(?:could(?:n't| not)|(?:was|were)(?:n't| not) able to|unable to|did(?:n't| not)|failed to|(?:has|have) not been able to)\b/i;

/*
 * Only the turn's own account counts. "The mailbox couldn't take it" describes the world; "I could
 * not send it" is the turn saying it did not do the thing.
 */
const FIRST_PERSON = /\b(?:I|I'm|I've|I'd|I'll|we|we're|we've)\b/;

/*
 * A sentence that asks for the owner's yes is not an admission of failure: the turn is waiting for
 * him, not reporting that it gave up. "I can't share it without your approval" was read as a
 * failure and marked the turn as having given up while it was asking.
 */
const ASKS_FOR_APPROVAL =
  /\b(?:without your (?:approval|permission|say-so|go-ahead)|your (?:approval|permission|say-so|go-ahead)|if you (?:approve|confirm|agree|want)|once you (?:approve|confirm|agree)|let me know|say the word|waiting for your)\b/i;

/**
 * The same actions as the infinitive, because an admission is phrased "could not <do>": a reply
 * says "I could not send it", never "I could not sent it". Verbs of finding and knowing are
 * deliberately absent: "I couldn't find that in the notes" is an answer, not a failure to act.
 */
const ACTION_INFINITIVE =
  /\b(?:add|archive|book|cancel|charge|confirm|create|delete|disable|download|enable|file|install|log|move|order|organi[sz]e|pay|post|publish|record|remove|rename|reserve|save|schedule|send|set|share|sort|star|update|upload|write)\b/i;

/** Every sentence in which the reply says the action did not happen. */
export function admittedFailures(text: string): string[] {
  const admissions: string[] = [];
  for (const sentence of sentences(text)) {
    if (NOT_A_CLAIM_OPENER.test(sentence)) continue;
    if (!FIRST_PERSON.test(sentence) || ASKS_FOR_APPROVAL.test(sentence)) continue;
    const admission = ADMISSION.exec(sentence);
    if (!admission) continue;
    if (!ACTION_INFINITIVE.test(sentence.slice(admission.index))) continue;
    admissions.push(sentence);
  }
  return [...new Set(admissions)];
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

/**
 * Whether the owner still needs a line from Mute after this reply.
 *
 * Only when the reply misleads. A claim the tools do not back needs the correcting line, because
 * that line is the only thing that says nothing happened. A reply that admits it did not do the
 * thing has already told him, in his own words and with the reason, so a second line saying it
 * again is one turn speaking twice - and the admission still rides on the record as kind
 * 'gave-up', which is where it is read from.
 *
 * This is a decision, not a detail of one condition in the runtime: without it here, the next
 * person to read `kind === 'claim'` has no way to know whether the admission was left out on
 * purpose or by an oversight.
 */
export function noticeOwed(claim: { kind: 'claim' | 'gave-up' } | undefined): boolean {
  return claim?.kind === 'claim';
}

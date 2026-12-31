/**
 * Read the reply before it goes out, and repair what can be repaired.
 *
 * The free tier's providers are uneven: one answers a request with a rate-limit message, one
 * returns a draft that repeats itself, one stops mid-sentence at the token ceiling, and one answers
 * with the prompt echoed back. Every one of those reaches the owner as if it were the answer,
 * because nothing between the provider and the caller reads it.
 *
 * This is the read. It is deterministic — no model call, no tokens, no waiting — so the cost of
 * checking every reply is the cost of a few regular expressions. A finding it can repair it repairs
 * (a provider's error line removed, a sentence repeated twice dropped, a code fence closed); a
 * finding it cannot repair it reports, and the reply still goes out with the finding logged by name
 * rather than the reply's text.
 */
export type FindingName =
  | 'empty'
  | 'provider-error'
  | 'placeholder'
  | 'echoed-ask'
  | 'repeated-sentence'
  | 'unclosed-fence'
  | 'dangling-end'
  | 'control-chars';

export interface Finding {
  name: FindingName;
  detail: string;
}

export interface ReviewedReply {
  /** What to send. Equal to the draft when nothing was repaired. */
  reply: string;
  findings: Finding[];
  /** True when the reply differs from the draft because this review changed it. */
  repaired: boolean;
  /** True when what is left cannot be sent as an answer at all. */
  unusable: boolean;
}

// A provider's own failure text, as it appears when the provider answers 200 with the error in the
// Body, or when a fallback hop's message is passed through instead of the answer.
const providerError =
  /(?:\b429\b|too many requests|rate[ -]?limit|quota|overloaded|bad gateway|service unavailable|upstream (?:error|timeout)|temporarily unavailable)/i;
const placeholder = /(?:\[insert[^\]]*\]|TODO\b|XXX\b|lorem ipsum|your answer here)/i;
const danglingEnd = /(?:,|\b(?:and|or|but|with|the)|(?:و|ثم|أو))$/;
const controlChars = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** The shape used to compare a reply against the ask: whitespace collapsed, case dropped. */
function normal(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Split into sentences, keeping the terminator so the reply can be rebuilt unchanged. */
function sentences(text: string): string[] {
  return text.match(/[^.!?\n]+[.!?]*\s*/g) ?? (text ? [text] : []);
}

export function reviewReply(draft: string, options: { ask?: string } = {}): ReviewedReply {
  const findings: Finding[] = [];
  let reply = draft.replace(controlChars, '');
  if (reply !== draft)
    findings.push({ name: 'control-chars', detail: 'removed control characters' });

  // A provider's error line is not part of an answer: drop the lines, keep the rest.
  const lines = reply.split('\n');
  const keptLines = lines.filter((line) => !providerError.test(line));
  if (keptLines.length !== lines.length) {
    findings.push({
      name: 'provider-error',
      detail: `${lines.length - keptLines.length} line(s) carried a provider failure`,
    });
    reply = keptLines.join('\n');
  }

  if (placeholder.test(reply)) {
    findings.push({ name: 'placeholder', detail: 'the reply still carries a placeholder' });
  }

  const ask = options.ask ? normal(options.ask) : '';
  if (ask && normal(reply) === ask) {
    findings.push({ name: 'echoed-ask', detail: 'the reply is the ask repeated' });
    return { reply: '', findings, repaired: reply !== draft, unusable: true };
  }

  // The same sentence twice in a row is one sentence.
  const parts = sentences(reply);
  const deduped: string[] = [];
  for (const part of parts) {
    const previous = deduped.at(-1);
    if (previous && normal(previous) === normal(part)) {
      if (!findings.some((finding) => finding.name === 'repeated-sentence'))
        findings.push({ name: 'repeated-sentence', detail: 'a sentence repeated twice in a row' });
      continue;
    }
    deduped.push(part);
  }
  if (deduped.length !== parts.length) reply = deduped.join('');

  // An odd number of fences means the reply opened one and never closed it.
  const fences = (reply.match(/```/g) ?? []).length;
  if (fences % 2 === 1) {
    findings.push({ name: 'unclosed-fence', detail: 'a code fence was left open' });
    reply = `${reply.trimEnd()}\n\`\`\``;
  }

  const trimmed = reply.trimEnd();
  if (trimmed && danglingEnd.test(trimmed)) {
    findings.push({ name: 'dangling-end', detail: 'the reply stops on a connector' });
  }

  reply = reply.trim();
  if (!reply) {
    // Nothing usable is left: either the draft was blank or it held only a provider's failure.
    findings.push({ name: 'empty', detail: 'nothing was left to send as an answer' });
    return { reply: '', findings, repaired: reply !== draft.trim(), unusable: true };
  }

  return { reply, findings, repaired: reply !== draft.trim(), unusable: false };
}

/**
 * Review every choice's message content in a provider's chat-completion body.
 *
 * The body is rebuilt field by field only where a content string changed; a body that does not
 * parse, or carries no content, is returned untouched so the caller's own sanitising still runs.
 */
export function reviewAnswerBody(
  raw: string,
  ask?: string,
): { text: string; findings: Finding[]; repaired: boolean; unusable: boolean } {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    /*
     * The body is already the answer text: a road that answers one whole body, or a gateway that
     * extracted choices[0].message.content before calling this. It gets the same review as a
     * content string inside an envelope - which is the point. Reading the envelope used to hide
     * an echoed ask inside a JSON blob and call it unusable by accident; the rule that an answer
     * repeating the ask is not an answer has to hold on the text itself.
     */
    const reviewed = reviewReply(raw, { ask });
    return {
      text: reviewed.reply,
      findings: reviewed.findings,
      repaired: reviewed.repaired,
      unusable: reviewed.unusable,
    };
  }
  const choices = Array.isArray(parsed.choices)
    ? (parsed.choices as Record<string, unknown>[])
    : [];
  const findings: Finding[] = [];
  let repaired = false;
  let usable = false;
  for (const choice of choices) {
    const message = (choice.message ?? {}) as Record<string, unknown>;
    if (typeof message.content !== 'string') continue;
    const reviewed = reviewReply(message.content, { ask });
    findings.push(...reviewed.findings);
    if (reviewed.repaired) {
      message.content = reviewed.reply;
      choice.message = message;
      repaired = true;
    }
    if (!reviewed.unusable) usable = true;
  }
  if (!choices.length) return { text: raw, findings, repaired, unusable: false };
  return { text: repaired ? JSON.stringify(parsed) : raw, findings, repaired, unusable: !usable };
}

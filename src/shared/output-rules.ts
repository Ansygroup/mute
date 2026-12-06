/*
 * Four rules about what Mute says, each one the inverse of a habit that makes
 * an answer untrustworthy: the same shape twice, "done" with nothing behind it,
 * a condition guessed instead of read, and a wall of detail where one result
 * was asked for.
 *
 * Each rule is a pure check so a test can hold it to a bad case and a good one.
 */
export interface LayoutShape {
  /** Line count, bucketed: short, medium, long. */
  length: 'short' | 'medium' | 'long';
  /** How the body is organised: prose, bullets, numbered, headings, table. */
  form: 'prose' | 'bullets' | 'numbered' | 'headings' | 'table' | 'mixed';
  /** Whether the first line is a standalone headline. */
  headline: boolean;
}

const bullets = /^\s*[-*•]\s+/;
const numbered = /^\s*\d+[.)]\s+/;
const heading = /^\s*#{1,6}\s+/;
const tableRow = /^\s*\|.*\|\s*$/;

export function layoutShape(text: string): LayoutShape {
  const lines = text.split('\n').filter((line) => line.trim());
  const forms = new Set<LayoutShape['form']>();
  if (lines.some((line) => bullets.test(line))) forms.add('bullets');
  if (lines.some((line) => numbered.test(line))) forms.add('numbered');
  if (lines.some((line) => heading.test(line))) forms.add('headings');
  if (lines.filter((line) => tableRow.test(line)).length >= 2) forms.add('table');
  if (
    lines.some(
      (line) =>
        !bullets.test(line) && !numbered.test(line) && !heading.test(line) && !tableRow.test(line),
    )
  )
    forms.add('prose');
  const form = forms.size === 0 ? 'prose' : forms.size > 1 ? 'mixed' : [...forms][0]!;
  return {
    length: lines.length <= 3 ? 'short' : lines.length <= 12 ? 'medium' : 'long',
    form,
    headline:
      lines.length > 1 &&
      lines[0]!.length <= 80 &&
      !bullets.test(lines[0]!) &&
      !numbered.test(lines[0]!),
  };
}

/** True when this output repeats the shape of the one before it. */
export function repeatsShape(previous: string | undefined, next: string): boolean {
  if (!previous) return false;
  const a = layoutShape(previous);
  const b = layoutShape(next);
  /*
   * Two short lines of prose are a conversation, not a template: most messages
   * are one or two plain sentences, and calling that a repeat would refuse half
   * of what a person says. A repeated shape means a repeated structure or a
   * long answer, which is where a template shows.
   */
  if (a.form === 'prose' && b.form === 'prose' && a.length !== 'long' && b.length !== 'long')
    return false;
  return a.length === b.length && a.form === b.form && a.headline === b.headline;
}

export interface OutputEvidence {
  /** Where the fact came from: a source id, a tool name, or a command. */
  source: string;
  /** The identifier of the thing that was read: a record id, a sha, a job id. */
  id: string;
  /** The version, digest or timestamp that proves this is the read that counts. */
  version: string;
}

export interface Completion {
  /** The words the output uses to say it is finished. */
  claim: string;
  evidence: OutputEvidence[];
}

/*
 * Work done on an artifact that leaves something behind: a merge, a deployment,
 * a booking, a verification. "Finished" and "done" are left out on purpose,
 * because a schedule or an event can finish without this turn doing anything.
 */
const doneWords = /\b(merged|deployed|shipped|booked|verified|confirmed)\b/i;

/** True when the text says something is finished. */
export function claimsCompletion(text: string): boolean {
  return doneWords.test(text);
}

/**
 * A "done" sentence with no evidence behind it is a guess wearing a verdict's
 * clothes. Returns the reason it is refused, or undefined when it holds.
 */
export function completionProblem(completion: Completion): string | undefined {
  if (!claimsCompletion(completion.claim)) return undefined;
  if (completion.evidence.length === 0)
    return 'A finished state needs the evidence that produced it, not a description of it.';
  for (const item of completion.evidence)
    if (!item.source.trim() || !item.id.trim() || !item.version.trim())
      return 'Every piece of evidence needs a source, an id and a version.';
  return undefined;
}

export interface SourceCondition {
  /** Where the condition was read. */
  url: string;
  /** The condition itself, in the source's own terms: licence, price, policy. */
  condition: string;
  /** When it was read, so a stale condition is visible rather than assumed. */
  readAt: string;
}

/**
 * A condition that was not read from its own source is a guess. Returns the
 * reason it is refused, or undefined when the condition carries its provenance.
 */
export function sourceConditionProblem(condition: SourceCondition | undefined): string | undefined {
  if (!condition) return 'A condition about an outside source must be read from that source.';
  if (!/^https:\/\//.test(condition.url.trim()))
    return 'A source condition needs the https address it was read from.';
  if (!condition.condition.trim()) return 'The condition itself is empty.';
  if (Number.isNaN(Date.parse(condition.readAt)))
    return 'A source condition needs the time it was read.';
  return undefined;
}

export interface Output {
  /** The one result. */
  result: string;
  /** Everything else, returned only when it was asked for. */
  details: string[];
}

/** The default answer is the result alone; details come back only when asked. */
export function defaultOutput(output: Output, askedForDetails: boolean): string {
  if (askedForDetails) return [output.result, ...output.details].filter(Boolean).join('\n\n');
  return output.result.trim();
}

/** Every rule at once, for a caller that wants one verdict. */
export function outputProblems(input: {
  previous?: string;
  next: string;
  completion?: Completion;
  sourceConditions?: (SourceCondition | undefined)[];
}): string[] {
  const problems: string[] = [];
  if (repeatsShape(input.previous, input.next))
    problems.push('This output repeats the shape of the one before it.');
  if (input.completion) {
    const problem = completionProblem(input.completion);
    if (problem) problems.push(problem);
  }
  for (const condition of input.sourceConditions ?? []) {
    const problem = sourceConditionProblem(condition);
    if (problem) problems.push(problem);
  }
  return problems;
}

const conditionWords =
  /\b(licen[cs]e|price|pricing|cost|fee|fees|policy|policies|terms|refund|expiry|expires|valid until)\b/i;

/*
 * Rules 3 and 4 as one verdict on a message that is about to go out: the text,
 * the conditions about outside sources it states, and the details it wants to
 * include.
 */
export function messageProblem(input: {
  text: string;
  conditions?: SourceCondition[];
  details?: string[];
  detailsAsked?: boolean;
}): string | undefined {
  if (input.details?.length && input.detailsAsked !== true)
    return 'The default output is the one result. Send the details only when they were asked for.';
  const conditions = input.conditions ?? [];
  if (conditionWords.test(input.text) && conditions.length === 0)
    return 'A condition about an outside source must be read from that source.';
  for (const condition of conditions) {
    const problem = sourceConditionProblem(condition);
    if (problem) return problem;
  }
  return undefined;
}

/** The message body: the result, and the details only when they were asked for. */
export function messageBody(text: string, details: string[] = [], asked = false): string {
  return defaultOutput({ result: text, details }, asked === true);
}

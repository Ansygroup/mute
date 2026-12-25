/*
 * Five gates that stop a turn from saying or doing something it has not earned. Each is named after
 * the failure it prevents, and each returns the sentence the turn is refused with, so a test can
 * hold it to a bad case and a good one.
 *
 * Three read what the turn recorded: a claim of verification with no command behind it, a job
 * called green that has no status, and a number nothing in the turn produced. Two read what the
 * turn is about to do: a command that already failed the same way twice, and a call filled with a
 * placeholder where a value belongs.
 *
 * Measured 2026-12-24, three times in one night: a check called green on a job that had not
 * started, two readings called verified with nothing run, and a patch claiming a base it was not
 * cut on. Each was a sentence the turn could not back, and the owner read it as fact.
 */

/** One thing a tool returned this turn, as the reply gate recorded it. */
export interface RecordedResult {
  /** The tool that produced the row. */
  tool: string;
  /** What it returned. */
  output: unknown;
  /** The command line it ran, when the tool ran one. */
  command?: string;
}

function textOf(output: unknown): string {
  if (typeof output === 'string') return output;
  try {
    return JSON.stringify(output) ?? String(output);
  } catch {
    return String(output);
  }
}

/** A row that proves a command ran: the command line and the output it printed. */
function commandBacked(result: RecordedResult): boolean {
  return (
    typeof result.command === 'string' &&
    result.command.trim() !== '' &&
    textOf(result.output).trim() !== ''
  );
}

const STATUS_KEYS = ['conclusion', 'status', 'state', 'result'];
const PASSING = new Set(['success', 'succeeded', 'passed', 'pass']);

function statusesIn(value: unknown, depth = 0): string[] {
  if (depth > 6 || value === null || typeof value !== 'object') return [];
  const out: string[] = [];
  if (Array.isArray(value)) {
    for (const item of value) out.push(...statusesIn(item, depth + 1));
    return out;
  }
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (STATUS_KEYS.includes(key) && typeof inner === 'string') out.push(inner.toLowerCase());
    else out.push(...statusesIn(inner, depth + 1));
  }
  return out;
}

function parseable(output: unknown): unknown {
  if (typeof output !== 'string') return output;
  const trimmed = output.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/**
 * What the recorded rows say about the status of a job.
 *
 * `absent` is the case that matters: a job read that came back with no status at all, which reads
 * like a pass to anyone skimming it and is not one.
 */
export function jobStatus(results: readonly RecordedResult[]): 'pass' | 'not-pass' | 'absent' {
  const statuses: string[] = [];
  for (const result of results) {
    const parsed = parseable(result.output);
    statuses.push(...statusesIn(parsed ?? result.output));
  }
  if (statuses.some((status) => PASSING.has(status))) return 'pass';
  return statuses.length === 0 ? 'absent' : 'not-pass';
}

const VERIFICATION_WORDS = /\b(verified|verifies|passing|passes|passed|green)\b/i;
const COUNT_CLAIM = /\b\d[\d,]*\s+(?:tests?|checks?|specs?|suites?)\b/i;

/** True when the text presents something as verified, green or counted as passing. */
export function claimsVerification(text: string): boolean {
  return VERIFICATION_WORDS.test(text) || COUNT_CLAIM.test(text);
}

/**
 * verified-means-command: a reply may not say something is verified, green or passing unless a row
 * behind it carries the command and the output it printed. Otherwise the word it has is "read".
 */
export function verifiedMeansCommand(
  text: string,
  results: readonly RecordedResult[],
): string | undefined {
  if (!claimsVerification(text)) return undefined;
  if (results.some(commandBacked)) return undefined;
  return 'This reply says something is verified and no command in this turn recorded what it printed. Run the command and quote its output, or say you read it rather than that it is verified.';
}

/** One stretch of an answer that its own evidence does not support. */
export interface VerifiedSpan {
  /** Offset of the unsupported text in the answer. */
  start: number;
  /** Offset just past it. */
  end: number;
  /** The unsupported text itself. */
  text: string;
  /** How sure the verifier is, 0 to 1. */
  score: number;
}

/** Below this the verifier's spans were formatting noise in every sample measured. */
export const VERIFIER_MIN_SCORE = 0.9;

/**
 * The rows the answer is held to, rendered the way the answer says them.
 *
 * Measured 2026-12-24: a row reading 1240.00 against a narration saying 1,240.00 produced false
 * positives at 0.57-0.74, and a gate that cries wolf gets turned off. So the rows take the answer's
 * own number style before they are compared, and the longest evidence is capped: 8,086 tokens of
 * evidence took 46.5 s for one answer, 226 tokens took about a second.
 */
export function renderContexts(results: readonly RecordedResult[], answer: string): string[] {
  const grouped = /\d{1,3}(?:,\d{3})+(?:\.\d+)?/.test(answer);
  const cap = 2_000;
  const rows = results.slice(-6);
  return rows.map((result) => {
    const text = textOf(result.output).slice(0, cap);
    if (!grouped) return text.replace(/(\d),(?=\d{3})/g, '$1');
    return text.replace(
      /(?<![\w.,-])(\d{4,9})(?:\.(\d+))?(?![\w.,-])/g,
      (whole, digits: string, fraction?: string) => {
        const year = digits.length === 4 && /^(?:19|20)\d{2}$/.test(digits);
        if (year) return whole;
        const groupedDigits = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        return fraction ? `${groupedDigits}.${fraction}` : groupedDigits;
      },
    );
  });
}

/**
 * verified-by-reading: the answer verifier's own verdict on the sentence. Any span at or above the
 * threshold and the turn may not call it verified; it says what it read and shows the span.
 */
export function verifierRefusal(
  spans: readonly VerifiedSpan[],
  minScore = VERIFIER_MIN_SCORE,
): string | undefined {
  const hits = spans.filter((span) => span.score >= minScore).sort((a, b) => b.score - a.score);
  const top = hits[0];
  if (!top) return undefined;
  const said = top.text.replace(/\s+/g, ' ').trim().slice(0, 200);
  return `The answer verifier found a sentence the rows do not support: "${said}" (${top.score.toFixed(2)}). Do not call this verified. Say what you read and quote the row, or drop the sentence.`;
}

const JOB_WORD =
  /\b(checks?|jobs?|runs?|builds?|ci|pipelines?|workflows?|suites?|tests?|branch|main)\b/i;
const GREEN_WORD = /\b(green|passing|passed|succe(?:ss|ssful|eded))\b/i;

/**
 * absent-job-is-not-green: a CI or job status that does not exist is not a pass. This is the
 * specific shape of the false green above, and it gets its own sentence because "the check is
 * green" and "I verified it" need different corrections.
 */
export function absentJobIsNotGreen(
  text: string,
  results: readonly RecordedResult[],
): string | undefined {
  if (!JOB_WORD.test(text) || !GREEN_WORD.test(text)) return undefined;
  if (results.length === 0) return undefined;
  if (results.some(commandBacked)) return undefined;
  if (jobStatus(results) === 'pass') return undefined;
  return 'A job this reply calls green has no status in anything the turn recorded. Read the job and quote its status, or say the check is unknown rather than green.';
}

const DURATION = /^(?:seconds?|minutes?|hours?|days?|weeks?|ms|mins?|hrs?|s|m|h)\b/i;

/* Money is claimed by its currency, wherever the symbol or code sits. */
const MONEY_BEFORE = /(?:[$€£¥]|\b(?:EGP|USD|EUR|GBP|SAR|AED|KWD|QAR|CAD|AUD|CHF|JPY)\s?)$/i;
const MONEY_AFTER = /^\s*(?:[$€£¥]|(?:EGP|USD|EUR|GBP|SAR|AED|KWD|QAR|CAD|AUD|CHF|JPY)\b)/i;

/* The things a turn produces rows of. A count of one of these is a claim about its own work. */
const RECORD_NOUN =
  '(?:records?|rows?|entries|invoices?|orders?|transactions?|results?|errors?|warnings?|tests?|checks?|commits?|branches|pull requests?|pages?)';

/**
 * The numbers in the text that claim something: an amount with its currency, a count of records, or
 * a record named by its number.
 *
 * It is deliberately not every numeral. Measured on 2026-12-25 over twenty-four ordinary replies, a
 * rule that took every digit refused a version, a port, a phone number and a step count, and a gate
 * that cries wolf on ordinary talk is a gate that gets turned off. Dates, clock times, durations,
 * versions, references, ordinals and plain figures are not claims and are not returned.
 */
export function claimedNumbers(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    if (/^\s*(?:```|~~~)/.test(raw)) continue;
    const line = raw.replace(/`[^`]*`/g, ' ');
    if (/^\s*\d+[.)]\s/.test(line)) continue;
    for (const match of line.matchAll(/(?<![\w#.:/-])(\d[\d,]*(?:\.\d+)?)/g)) {
      const value = match[1]!;
      const at = match.index ?? 0;
      const before = line.slice(0, at);
      const after = line.slice(at + value.length);
      if (/^[\w.:/-]/.test(after)) continue;
      if (DURATION.test(after.trimStart())) continue;
      const money = MONEY_BEFORE.test(before) || MONEY_AFTER.test(after);
      const counted = new RegExp(`^\\s+${RECORD_NOUN}\\b`, 'i').test(after);
      const named = new RegExp(`(?:^|[^\\w])${RECORD_NOUN}\\s+$`, 'i').test(before);
      if (money || counted || named) out.push(value);
    }
  }
  return out;
}

function numbersIn(value: string): Set<string> {
  const found = new Set<string>();
  for (const match of value.matchAll(/\d[\d,]*(?:\.\d+)?/g)) found.add(match[0].replace(/,/g, ''));
  return found;
}

/**
 * unsourced-number: a number in an answer without a source row says it is not sure rather than
 * continuing. A number the turn never produced is the shape a guessed figure takes.
 */
export function unsourcedNumber(
  text: string,
  results: readonly RecordedResult[],
): string | undefined {
  const stated = claimedNumbers(text);
  if (stated.length === 0) return undefined;
  const known = new Set<string>();
  for (const result of results) {
    for (const number of numbersIn(textOf(result.output))) known.add(number);
    if (result.command) for (const number of numbersIn(result.command)) known.add(number);
  }
  const missing = stated.filter((number) => !known.has(number.replace(/,/g, '')));
  if (missing.length === 0) return undefined;
  const named = [...new Set(missing)].slice(0, 3).join(', ');
  return `These numbers do not come from anything this turn recorded: ${named}. Quote the result they came from, or say you are not sure rather than state them.`;
}

const PLACEHOLDER =
  /(?:<[^<>\n]{1,40}>|\b(?:tbd|fixme|changeme|placeholder)\b|\bxxx+\b|\byour[-_ ]?(?:name|email|address|number|token|key)\b)/i;

/** Fields that carry prose or a command rather than a value the turn has to supply. */
const FREE_TEXT = new Set(['command', 'script', 'code', 'content', 'text', 'body', 'message']);

function firstPlaceholder(value: unknown, path: string, depth = 0): string | undefined {
  if (depth > 4) return undefined;
  if (typeof value === 'string') {
    const found = PLACEHOLDER.exec(value);
    return found ? `${path} is ${JSON.stringify(found[0])}` : undefined;
  }
  if (Array.isArray(value))
    for (const [index, item] of value.entries()) {
      const found = firstPlaceholder(item, `${path}[${index}]`, depth + 1);
      if (found) return found;
    }
  if (value && typeof value === 'object')
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (FREE_TEXT.has(key.toLowerCase())) continue;
      const found = firstPlaceholder(inner, path ? `${path}.${key}` : key, depth + 1);
      if (found) return found;
    }
  return undefined;
}

/**
 * ask-dont-guess: a value the turn needs and does not have is asked for or reported missing, never
 * filled from a plausible default. A placeholder in a field is that default.
 */
export function askDontGuess(params: unknown): string | undefined {
  const found = firstPlaceholder(params, '');
  if (!found) return undefined;
  return `This call fills a field with a placeholder: ${found}. A value the turn does not have is asked for or reported missing, never filled with a placeholder.`;
}

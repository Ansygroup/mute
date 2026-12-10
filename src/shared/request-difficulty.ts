/**
 * How hard one request is, from signals that are counted rather than guessed.
 *
 * The free-tier chain is ordered once, for latency and safety, so every request walks it in the
 * same order: a one-line greeting and a four-item list of work both take whichever provider
 * answers first. This classifies the request itself so the chain can put a stronger free model
 * first when the request needs one, and leave the fast path alone when it does not.
 *
 * Nothing here calls a model or reads a reply: every signal is a property of the text that
 * arrives, so the same request always gets the same class and classifying it costs no tokens.
 */
export type RequestDifficulty = 'light' | 'standard' | 'hard';

/** One counted signal, kept with its weight so a classification can be read back. */
export interface DifficultySignal {
  name: string;
  weight: number;
}

const codeFence = /```/;
const inlineCode = /`[^`\n]+`/g;
const arithmetic = /\d\s*[-+*/%=]\s*\d/;
const listLine = /^\s*(?:[-*]|\d+[.)])\s+\S/gm;
const buildVerb =
  /\b(?:refactor|debug|migrate|implement|design|architect|prove|derive|optimi[sz]e|benchmark|audit|group|plan)\b/i;
// The verbs a request uses to ask for work, counted once each however often they repeat.
const taskVerb =
  /\b(?:find|search|look up|read|tell me|summari[sz]e|compare|contrast|draft|write|move|reschedule|send|create|update|check|decide|recommend|pick|choose|rank|list)\b/gi;
// A second clause is a second thing to do: "find X and tell me Y" is two steps, not one.
const clauseJoin = /\b(?:and then|then|and|plus|after that|also)\b/gi;
// A requirement that the answer carry evidence or numbers is work the model has to do.
const evidenceAsk =
  /\b(?:include the source|with the source|where you got|with the numbers|give me the numbers|cite|each with)\b/i;

/** Every signal this classifier counts, in the order it reports them. */
export function difficultySignals(text: string, context: { historyRows?: number } = {}) {
  const signals: DifficultySignal[] = [];
  const verbs = new Set((text.match(taskVerb) ?? []).map((verb) => verb.toLowerCase()));
  if (verbs.size >= 3) signals.push({ name: 'three-asks', weight: 3 });
  else if (verbs.size === 2) signals.push({ name: 'two-asks', weight: 2 });
  else if (verbs.size === 1) signals.push({ name: 'one-ask', weight: 1 });
  const joins = (text.match(clauseJoin) ?? []).length;
  if (joins >= 2) signals.push({ name: 'many-clauses', weight: 1 });
  if (codeFence.test(text)) signals.push({ name: 'code-block', weight: 2 });
  else if ((text.match(inlineCode) ?? []).length >= 2)
    signals.push({ name: 'inline-code', weight: 1 });
  if (arithmetic.test(text)) signals.push({ name: 'arithmetic', weight: 1 });
  if ((text.match(listLine) ?? []).length >= 3) signals.push({ name: 'list-of-work', weight: 1 });
  if (evidenceAsk.test(text)) signals.push({ name: 'evidence-asked-for', weight: 1 });
  if (buildVerb.test(text)) signals.push({ name: 'build-verb', weight: 1 });
  if (text.length >= 400) signals.push({ name: 'long-request', weight: 1 });
  if ((context.historyRows ?? 0) >= 8) signals.push({ name: 'long-conversation', weight: 1 });
  return signals;
}

/** The class a request falls in: four points of work is hard, two is standard. */
export function requestDifficulty(
  text: string,
  context: { historyRows?: number } = {},
): { difficulty: RequestDifficulty; score: number; signals: DifficultySignal[] } {
  const signals = difficultySignals(text, context);
  const score = signals.reduce((total, signal) => total + signal.weight, 0);
  const difficulty: RequestDifficulty = score >= 4 ? 'hard' : score >= 2 ? 'standard' : 'light';
  return { difficulty, score, signals };
}

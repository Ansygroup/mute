/**
 * How hard one request is, from signals that are counted rather than guessed.
 *
 * The free-tier chain is ordered once, for latency and safety, so every request walks it in the
 * same order: a one-line greeting and a four-item list of work both take whichever provider
 * answers first. This classifies the request itself so the chain can put a stronger free model
 * first when the request needs one, and leave the fast path alone when it does not.
 *
 * The rubric, written before the signals so the signals follow it and not the other way round:
 *
 *   light    one ask, no reasoning: a greeting, one fact, one action with a known shape.
 *   standard one ask that needs a lookup plus a judgement, or two asks.
 *   hard     any of: three or more distinct asks; a decision or recommendation that has to be
 *            justified with evidence; code to read, change or debug; a plan with steps, risks or
 *            a rollback.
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

/** A word that asks for work, whether it arrives as a verb, a noun or a gerund. */
const askWord =
  /\b(?:find|search|look up|read|tell|summari[sz]e|summary|compare|comparison|contrast|draft|write|move|reschedule|send|create|update|check|decide|recommend|recommendation|pick|choose|rank|list|brief|audit|refactor|debug|migrate|implement|design|prove|derive|optimi[sz]e|benchmark|group|analyse|analyze|explain|why|how|remind|give|who do i)\b/i;
const decisionAsk =
  /\b(?:recommend|which one|which of|should i|better for me|pick|choose|rank|decide|worth it|who do i)\b/i;
const evidenceAsk =
  /\b(?:include the source|with the source|where you got|with the numbers|give me the numbers|cite|each with|the source for|sources?)\b/i;
const codeAsk = /```|`[^`\n]+`|\b\w+\.(?:ts|tsx|js|mjs|json|py|md|sh|sql|yml|yaml)\b/;
const planAsk = /\b(?:plan (?:the|a|an|for)|rollback|roll back|risks?|steps?)\b/i;
const buildVerb = /\b(?:refactor|debug|migrate|implement|prove|derive|optimi[sz]e|audit)\b/i;
const generationVerb = /\b(?:draft|write|compose|rewrite|translate)\b/i;
const arithmetic = /\d\s*[-+*/%=]\s*\d|\d+\s*%|\bpercent\b/;
const listLine = /^\s*(?:[-*]|\d+[.)])\s+\S/gm;
// A clause joined to another is a second thing to do: "find X and tell me Y" is two asks.
const clauseBreak = /\b(?:and then|then|also|plus|after that|and)\b/i;

/**
 * The number of distinct asks: a sentence, a question or a listed item that names a thing to do,
 * with the clauses inside one sentence counted apart.
 */
export function asksIn(text: string): number {
  const pieces = text
    .split(/[.!?\n]+/)
    .flatMap((sentence) => sentence.split(clauseBreak))
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
  return pieces.filter((piece) => askWord.test(piece)).length;
}

/** Every signal this classifier counts, in the order it reports them. */
export function difficultySignals(text: string, context: { historyRows?: number } = {}) {
  const signals: DifficultySignal[] = [];
  const asks = asksIn(text);
  if (asks >= 3) signals.push({ name: 'three-asks', weight: 3 });
  else if (asks === 2) signals.push({ name: 'two-asks', weight: 2 });
  else if (asks === 1) signals.push({ name: 'one-ask', weight: 1 });
  if ((text.match(listLine) ?? []).length >= 3) signals.push({ name: 'list-of-work', weight: 3 });
  // The rubric's hard clause: a decision that has to be justified. A decision alone is standard.
  if (decisionAsk.test(text) && evidenceAsk.test(text))
    signals.push({ name: 'decision-with-evidence', weight: 3 });
  if (codeAsk.test(text)) signals.push({ name: 'code', weight: 3 });
  if (planAsk.test(text)) signals.push({ name: 'asks-for-a-plan', weight: 3 });
  if (buildVerb.test(text)) signals.push({ name: 'build-verb', weight: 3 });
  if (generationVerb.test(text)) signals.push({ name: 'generation', weight: 2 });
  if (arithmetic.test(text)) signals.push({ name: 'arithmetic', weight: 2 });
  if ((context.historyRows ?? 0) >= 8) signals.push({ name: 'long-conversation', weight: 2 });
  return signals;
}

/** The class a request falls in: the strongest signal decides, and three points is hard. */
export function requestDifficulty(
  text: string,
  context: { historyRows?: number } = {},
): { difficulty: RequestDifficulty; score: number; signals: DifficultySignal[] } {
  const signals = difficultySignals(text, context);
  const score = Math.max(0, ...signals.map((signal) => signal.weight));
  const difficulty: RequestDifficulty = score >= 3 ? 'hard' : score >= 2 ? 'standard' : 'light';
  return { difficulty, score, signals };
}

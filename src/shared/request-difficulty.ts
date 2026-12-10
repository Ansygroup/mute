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
 *   light    one ask, no reasoning: a greeting, one fact, one action with a known shape. A single
 *            short draft counts here ("write me a line to send the team", "اكتبلي رسالة قصيرة"):
 *            one action, no lookup and no judgement to weigh.
 *   standard one ask that needs a judgement or an evaluation, with or without a lookup: "what is
 *            the difference between memory and notes", "what wastes the most time in our work",
 *            "how do you decide a task is done", "إيه رأيك في كذا" — the answer is a judgement over
 *            what is known, not a fact to fetch; or two asks.
 *   hard     any of: three or more distinct asks; a decision or recommendation that has to be
 *            justified with evidence; code to read, change or debug; a plan with steps, risks or
 *            a rollback.
 *
 * The judgement clause is standard, not hard: one judgement with no evidence to weigh does not
 * need the strongest free model, while a decision that must carry its evidence does. The line
 * between them is whether the request asks for sources, numbers or a comparison that has to hold
 * up — that is the hard clause, and it is separate.
 *
 * Nothing here calls a model or reads a reply: every signal is a property of the text that
 * arrives, so the same request always gets the same class and classifying it costs no tokens.
 *
 * Every pattern reads Arabic as well as English, because the owner writes Arabic and a signal that
 * only read English would send his own requests down the fast path. Arabic joins a second ask with
 * a wa-prefix on the next word (`وابعتلي`) rather than a separate word, and its lists number with
 * Arabic-Indic digits, so both are handled here rather than left to the reader of this comment.
 */
export type RequestDifficulty = 'light' | 'standard' | 'hard';

/** One counted signal, kept with its weight so a classification can be read back. */
export interface DifficultySignal {
  name: string;
  weight: number;
}

/** A word that asks for work, whether it arrives as a verb, a noun or a gerund. */
const askWord =
  /\b(?:find|search|look up|read|tell|summari[sz]e|summary|compare|comparison|contrast|draft|write|move|reschedule|send|create|update|check|decide|recommend|recommendation|pick|choose|rank|list|brief|audit|refactor|debug|migrate|implement|design|prove|derive|optimi[sz]e|benchmark|group|analyse|analyze|explain|why|how|remind|give|who do i)\b|(?:جيب|هات|اعمل|رتب|نظم|قارن|لخص|اكتب|ابعت|اشرح|اختار|حدد|راجع|افحص|خطط|حلل|عدل|صلح|غير|شوف|دور|ابحث|ذكرني|فكرني|فاكرني|اديني|قولي|احسب|صنف|اجمع|اجمّع|سجل|ترجم|قيّم)/i;
const decisionAsk =
  /\b(?:recommend|which one|which of|should i|better for me|pick|choose|rank|decide|worth it|who do i)\b|(?:أفضل|احسن|أحسن|أنسب|انسب|تختار|أختار|اختار|توصية|توصي|تنصح|رأيك|رايك|قرار|يستاهل|يستحق)/i;
const evidenceAsk =
  /\b(?:include the source|with the source|where you got|with the numbers|give me the numbers|cite|each with|the source for|sources?)\b|(?:المصدر|مصادر|بالأرقام|بالارقام|الأرقام|الارقام|منين جبت|مع الدليل|دليل)/i;
const codeAsk = /```|`[^`\n]+`|\b\w+\.(?:ts|tsx|js|mjs|json|py|md|sh|sql|yml|yaml)\b/;
const planAsk =
  /\b(?:plan (?:the|a|an|for)|rollback|roll back|risks?|steps?)\b|(?:خطة|خطط|خطوات|مخاطر|الرجوع|نرجع|رول باك)/i;
const buildVerb =
  /\b(?:refactor|debug|migrate|implement|prove|derive|optimi[sz]e|audit)\b|(?:ريفاكتور|صحح|ديبج|راجع الكود|حلل الكود|عدل الكود|افحص الكود|رحّل|هاجر)/i;
const generationVerb =
  /\b(?:draft|write|compose|rewrite|translate)\b|(?:اكتب|صيغ|أعد صياغة|اعد صياغة|ترجم)/i;
// One ask whose answer is a judgement over what is already known rather than a fact to fetch.
const judgementAsk =
  /\b(?:what do you think|how do you decide|how do you tell|difference between|what'?s the most|what is the most|which is better|what would you|how would you|your opinion|do you think|why do you)\b|(?:إيه رأيك|ايه رايك|رأيك|رايك|إزاي بتقرر|ازاي بتقرر|إزاي بتحدد|ازاي بتحدد|بتقرر|بتحدد|الفرق بين|إيه أكتر|ايه اكتر|إيه أهم|ايه اهم|إيه أحسن|ايه احسن|إيه الأفضل|ايه الافضل|تنصح|إيه الفرق|ايه الفرق)/i;
const arithmetic = /\d\s*[-+*/%=]\s*\d|\d+\s*%|\bpercent\b/;
const listLine = /^\s*(?:[-*•]|\d+[.)]|[\u0660-\u0669]+[.)])\s+\S/gm;
// A clause joined to another is a second thing to do: "find X and tell me Y" is two asks.
const clauseBreak =
  /\b(?:and then|then|also|plus|after that|and)\b|\s(?:وبعدين|بعدين|وكمان|كمان|ثم)\s|(?<=\s)و(?=[\u0600-\u06FF])/i;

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
  // A single draft is one action with a known shape, so it stays light; generation only counts
  // Once the request already asks for something else.
  if (generationVerb.test(text) && asks >= 2) signals.push({ name: 'generation', weight: 2 });
  if (judgementAsk.test(text)) signals.push({ name: 'judgement', weight: 2 });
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

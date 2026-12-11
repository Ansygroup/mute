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
 *            one action, no lookup and no judgement to weigh - and only with proof of it: a
 *            greeting or a thank-you with no ask in it, a reminder, or one short line. A direct
 *            definition or one known fact is light too ("Define X", "what is X", "إيه هو X").
 *   standard one ask that needs a judgement or an evaluation, with or without a lookup: "what is
 *            the difference between memory and notes", "what wastes the most time in our work",
 *            "how do you decide a task is done", "إيه رأيك في كذا" — the answer is a judgement over
 *            what is known, not a fact to fetch; or two asks. An explanation is standard only
 *            when it is a comparison or a breakdown ("الفرق بين X وY", "اشرح إزاي بيعمل كذا"),
 *            and steps toward one output are one ask: a conditional step that produces the same
 *            artefact continues the chain, while a conditional that branches to a different
 *            artefact (a list, a report) is a second ask.
 *   hard     any of: three or more distinct asks; a decision or recommendation that has to be
 *            justified with evidence; code to read, change or debug; a plan with steps, risks or
 *            a rollback.
 *
 * The judgement clause is standard, not hard: one judgement with no evidence to weigh does not
 * need the strongest free model, while a decision that must carry its evidence does. The line
 * between them is whether the request asks for sources, numbers or a comparison that has to hold
 * up — that is the hard clause, and it is separate.
 *
 * The three classes, in the words they are applied with, so a disagreement is about the request and
 * not about the words:
 *
 *   light    The request ends in a sentence or two and needs nothing read or judged: a greeting, a
 *            thank you, a short draft, a reminder, recalling something already known.
 *   standard One deliverable that needs the model to read, understand and judge: a summary, an
 *            explanation, reading an email and saying whether it needs a reply, an opinion on work,
 *            a comparison of two things, a simple plan.
 *   hard     At least one of: a decision that has to be justified with sources or numbers; code or
 *            a bug to fix; a plan with risks and a rollback; or three independent asks in one
 *            message.
 *
 * The verb does not decide the class on its own: "remind me" or "tell me" is not a recall when what
 * is wanted is a judgement, and "three headlines" is one deliverable rather than three asks. A verb
 * repeated over the same deliverable is not a second ask: "fix it and tell me why" is one hard
 * request, while "send a report, search for the cause and suggest three fixes" is three.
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

const tashkeel = /[\u064B-\u0652\u0670\u0640]/g;

/**
 * The text as the patterns below read it.
 *
 * Arabic diacritics are dropped and the hamza forms are folded to their bare letter, so `أعمل` and
 * `اعمل` are the same word, `إيه` and `ايه` are the same word, and `ى` and `ي` are the same letter.
 * The owner writes both spellings; a pattern that knew only one of them missed the other without
 * saying so, which is how a request to fix a deploy-breaking 500 error scored as a greeting.
 */
export function normaliseText(text: string): string {
  return text
    .replace(tashkeel, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629(?=[\s.,!?،؛:]|$)/g, '\u0647');
}

/** A word that asks for work, whether it arrives as a verb, a noun or a gerund. */
const askWord =
  /\b(?:find|search|look up|read|tell|summari[sz]e|summary|compare|comparison|contrast|draft|write|move|reschedule|send|create|update|check|decide|recommend|recommendation|pick|choose|rank|list|brief|audit|refactor|debug|migrate|implement|design|prove|derive|optimi[sz]e|benchmark|group|analyse|analyze|explain|why|how|remind|give|who do i|change|edit|rename|extract|pull out)\b|(?:جيب|هات|اعمل|رتب|نظم|قارن|لخص|اكتب|ابعت|اشرح|اختار|حدد|راجع|افحص|خطط|حلل|عدل|صلح|شوف|دور|ابحث|ذكرني|فكرني|فاكرني|اديني|قولي|احسب|صنف|اجمع|اجمّع|سجل|ترجم|قيّم|اقرا|اقرأ|اقترح|اختبر|صحح|اصلح|أصلح|رشح|رشّح|قلي|قلّي|قوللي|قللي|اذكر|استخرج|استخلص|identify|recommend|choose|which should i)/i;
const decisionAsk =
  /\b(?:recommend|which one|which of|should i|better for me|pick|choose|rank|decide|worth it|who do i)\b|(?:أفضل|احسن|أحسن|أنسب|انسب|تختار|أختار|اختار|توصية|توصي|تنصح|رأيك|رايك|قرار|يستاهل|يستحق)/i;
const evidenceAsk =
  /\b(?:include the source|with the source|where you got|with the numbers|give me the numbers|cite|each with|the source for|sources?)\b|(?:المصدر|مصادر|بالأرقام|بالارقام|الأرقام|الارقام|منين جبت|مع الدليل|دليل|استند إلى|استنادا إلى|بناء على|بناءً على|مرجع|مصدر)/i;
// Code asked for in words: "write a function", "include tests", "fix this error". The artifact
// Never appears in the text, so the fence-and-filename check above cannot see it.
const codeRequest =
  /\b(?:write|create|build|add|refactor|fix)\s+(?:a|an|the|this|that)?\s*(?:function|script|component|query|class|module|endpoint|migration|method|handler|hook|test)\b|\b(?:include|add|write|with)\s+(?:unit\s+)?tests?\b|\bfix (?:this|the) (?:error|bug|failing test)\b|(?:اكتب|اعمل)\s+(?:فانكشن|داله|دالة|سكربت|كومبوننت|استعلام|كلاس|موديول|اختبار)|(?:مع|بـ|بال)الاختبارات|صلح (?:الخطا|الباج|المشكلة) ده|\b(?:crashes|fails|throws (?:an )?error|traceback|typeerror)\b/i;
const codeAsk = /```|`[^`\n]+`|\b\w+\.(?:ts|tsx|js|mjs|json|py|md|sh|sql|yml|yaml)\b/;
// A plan on its own is one deliverable that needs judgement; the hard clause is a plan that has to
// Carry its risks, its steps or its rollback, which is what the rubric asks for.
const planWord = /\b(?:plan (?:the|a|an|for)|خطة|خطط)\b|(?:خطه|خطط)/i;
const planRisk =
  /\b(?:rollback|roll back|risks?|steps?|contingency)\b|(?:مخاطر|الرجوع|نرجع|خطوات|رول باك|خطه رجوع|خطة رجوع)/i;
const buildVerb =
  /\b(?:refactor|debug|migrate|implement|prove|derive|optimi[sz]e|audit)\b|(?:ريفاكتور|صحح|صلح|اصلح|ديبج|راجع الكود|حلل الكود|عدل الكود|افحص الكود|رحّل|هاجر)/i;
const generationVerb =
  /\b(?:draft|write|compose|rewrite|translate)\b|(?:اكتب|صيغ|أعد صياغة|اعد صياغة|ترجم)/i;
// One ask whose answer is a judgement over what is already known rather than a fact to fetch.
const judgementAsk =
  /\b(?:what do you think|how do you decide|how do you tell|difference between|what'?s the most|what is the most|which is better|what would you|how would you|your opinion|do you think|why do you|which (?:is|one is) (?:clearer|better|cheaper|faster|simpler|easier)|which of (?:these|the two)|is it better)\b|(?:إيه رأيك|ايه رايك|رأيك|رايك|إزاي بتقرر|ازاي بتقرر|إزاي بتحدد|ازاي بتحدد|بتقرر|بتحدد|الفرق بين|إيه أكتر|ايه اكتر|إيه أهم|ايه اهم|إيه أحسن|ايه احسن|إيه الأفضل|ايه الافضل|تنصح|بصراحه|بصراحة|واضح|محترم|نبره|نبرة|إيه الفرق|ايه الفرق|اللي ناقص|ايه الناقص|إيه الناقص|اوضح|أوضح|انسب|أنسب|ارخص|أرخص|اسرع|أسرع)/i;
const countedDeliverable =
  /(?:\b(?:give me|send me|write me|make me|i need|i want)\s+(?:\d+|two|three|four|five)\s+\w+)|(?:(?:عايز|محتاج|مطلوب|اديني|هاتلي)\s+(?:\d+|[\u0660-\u0669]+|اتنين|تلات|تلاته|اربعه|خمسه)\s+\S+)/i;
// A clause that asks for the reason behind the same deliverable is not a second ask: "fix it and
// Tell me why" is one hard request, not two.
const sameDeliverable =
  /(?:،|,|\s)+(?:و)?(?:قوللي|قلّي|قللي|قولى|واشرح|اشرح|واذكر|اذكر)\s+(?:السبب|سبب|ليه|ليش|إيه المطلوب|ايه المطلوب|اختيارك|اختيارك ده)[^.!?\n]*/gi;
const makeDeliverable =
  /\bmake (?:a|an|the) (?:list|summary|plan|draft|report|table|checklist|outline)\b|(?:اعمل|حضر)\s+(?:ليستة|قائمة|ملخص|جدول)/i;
const explainAsk = /\bexplain\b|(?:اشرح|وضح|وضّح|فسر|فسّر)/i;
// A recommendation that has to hold up against three or more named criteria is the hard clause,
// Even when the request does not name a source: the work is weighing the criteria, not fetching one.
const recommendation =
  /\b(?:recommend|which should i|choose|pick)\b|(?:رشح|رشّح|أنصح|انصح|اختار|أختار)/i;
const comparison = /\bcompare\b|(?:قارن|مقارنة)/i;
const criterionBreak = /[,،]|\sو(?=[\u0600-\u06FF])|\band\b/gi;
const arithmetic = /\d\s*[-+*/%=]\s*\d|\d+\s*%|\bpercent\b/;
const listLine = /^\s*(?:[-*•]|\d+[.)]|[\u0660-\u0669]+[.)])\s+\S/gm;
// A message that is only a greeting or a thank-you is conversation, not work: it has no ask in it
// At all. Anything that carries an ask falls through to the floor like every other request.
const socialOnly =
  /\b(?:hi|hey|hello|thanks|thank you|that worked|good morning|good evening|how are you)\b|(?:السلام عليكم|صباح الخير|صباح الفل|مساء الخير|شكرا|شكراً|تسلم|تسلملي|تمام|عامل ايه|عامله ايه|كيفك|كيف حالك|بخير|ازيك|إزيك|اهلا|أهلا)/i;
// A reminder is one line with a time in it, and the work is the reminder, not the reasoning.
const reminderAsk = /\bremind me\b|(?:فكرني|فكّرني|ذكرني)/i;
// A decision between two prices that has to be worked out: two numbers and a calculation, or two
// Alternatives joined by "ولا". The numbers are the evidence, so the request is hard on its own.
const numberToken = /(?:\d|[\u0660-\u0669])+(?:[.,](?:\d|[\u0660-\u0669])+)?/g;
const calcWord =
  /\b(?:calculate|compute|work out|how much)\b|(?<![\u0600-\u06FF])(?:احسب|احسبها|احسبه|احسبلي|كم)(?![\u0600-\u06FF])/i;
const twoAlternatives = /(?<![\u0600-\u06FF])ولا(?![\u0600-\u06FF])/i;
// Steps toward one output are one ask: reading a message and reporting on it is a single
// Deliverable, and a conditional step that produces the same artefact is part of the same chain.
// A conditional that branches to a different artefact is a second ask, which is what
// `freshDeliverable` separates.
const inspectionVerb = /\b(?:read|check|look at|open|review)\b|(?:اقرا|اقرأ|شوف|راجع|افحص|بص)/i;
const reportVerb =
  /\b(?:tell|say|explain|let me know|summari[sz]e)\b|(?:قوللي|قلّي|قللي|قولي|وضح|وضّح|اشرح)/i;
const conditionalMarker = /\b(?:if|whether|in case)\b|(?:ولو|لو|إذا|اذا|في حالة|بشرط)/i;
const freshDeliverable =
  /\b(?:list|table|report|summary|checklist|draft|plan|schedule)\b|(?:قايمة|قائمة|ليستة|جدول|تقرير|ملخص|مسودة|خطة)/i;
// A question about why something broke is a cause to find, which is the debugging clause of the
// Hard class whether or not it also counts as a second ask.
const failureWord =
  /\b(?:fail(?:s|ed|ing)?|broke|broken|crash(?:es|ed)?|error|bug|regression|regressed)\b|(?:بيبوظ|باظ|بوظ|مش شغال|مش بيشتغل|غلط|بيفشل|فشل)/i;
const whyQuestion = /\bwhy\b|(?:ليه|ليش|إزاي حصل|ازاي حصل)/i;
const generationAsk = /\b(?:write|draft|make|create|build)\b|(?:اكتب|اكتبلي|صيغ|جهز|حضر|اعمل)/i;
// An explanation is a comparison or a breakdown; a definition is one known fact.
const breakdownMarker =
  /\b(?:how|why|works?|what\s+(?:\w+\s+){0,3}does|difference|step by step)\b|(?:إزاي|ازاي|كيف|ليه|ليش|بيشتغل|بتشتغل|بيعمل إيه|بتعمل إيه|بيعمل ايه|الفرق|خطوات|خطوة)/i;
// A clause joined to another is a second thing to do: "find X and tell me Y" is two asks.
const clauseBreak =
  /\b(?:and then|then|also|plus|after that|and)\b|\s(?:وبعدين|بعدين|وكمان|كمان|ثم)\s|(?<=\s)و(?=[\u0600-\u06FF])|[,،]/i;

/**
 * The number of distinct asks: a sentence, a question or a listed item that names a thing to do,
 * with the clauses inside one sentence counted apart.
 */
export function asksIn(text: string): number {
  const pieces = normaliseText(text)
    .replace(sameDeliverable, '')
    .split(/[.!?\n]+/)
    .flatMap((sentence) => sentence.split(clauseBreak))
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);

  let asks = 0;
  for (let index = 0; index < pieces.length; index += 1) {
    const piece = pieces[index] as string;
    const carries = askWord.test(piece) || makeDeliverable.test(piece);
    if (!carries) continue;
    // "read this and tell me" is one ask: the inspection is a step inside the report.
    const inspectionOnly =
      inspectionVerb.test(piece) && !reportVerb.test(piece) && !makeDeliverable.test(piece);
    if (inspectionOnly && reportVerb.test(pieces[index + 1] ?? '')) continue;
    // A conditional step that produces the same artefact continues the chain; one that names a
    // Different artefact is its own ask.
    const previous = pieces[index - 1] ?? '';
    const conditional =
      conditionalMarker.test(piece) ||
      (conditionalMarker.test(previous) && !askWord.test(previous));
    if (conditional && generationAsk.test(piece) && !freshDeliverable.test(piece)) continue;
    asks += 1;
  }
  return asks;
}

/** Every signal this classifier counts, in the order it reports them. */
export function difficultySignals(text: string, context: { historyRows?: number } = {}) {
  const signals: DifficultySignal[] = [];
  const text2 = normaliseText(text);
  const asks = asksIn(text2);
  if (asks >= 3) signals.push({ name: 'three-asks', weight: 3 });
  else if (asks === 2) signals.push({ name: 'two-asks', weight: 2 });
  else if (asks === 1) signals.push({ name: 'one-ask', weight: 1 });
  if ((text2.match(listLine) ?? []).length >= 3) signals.push({ name: 'list-of-work', weight: 3 });
  // The rubric's hard clause: a decision that has to be justified. A decision alone is standard.
  if (decisionAsk.test(text2) && evidenceAsk.test(text2))
    signals.push({ name: 'decision-with-evidence', weight: 3 });
  if (codeAsk.test(text2) || codeRequest.test(text2)) signals.push({ name: 'code', weight: 3 });
  if (planRisk.test(text2)) signals.push({ name: 'asks-for-a-plan', weight: 3 });
  else if (planWord.test(text2)) signals.push({ name: 'asks-for-a-plan', weight: 2 });
  // "three headlines", "٣ عناوين": one deliverable that still has to be judged, so standard.
  if (countedDeliverable.test(text2)) signals.push({ name: 'counted-deliverable', weight: 2 });
  if (buildVerb.test(text2)) signals.push({ name: 'build-verb', weight: 3 });
  // A single draft is one action with a known shape, so it stays light; generation only counts
  // Once the request already asks for something else.
  if (generationVerb.test(text2) && asks >= 2) signals.push({ name: 'generation', weight: 2 });
  if (judgementAsk.test(text2)) signals.push({ name: 'judgement', weight: 2 });
  if (whyQuestion.test(text2) && failureWord.test(text2))
    signals.push({ name: 'cause-to-find', weight: 3 });
  if (explainAsk.test(text2) && breakdownMarker.test(text2))
    signals.push({ name: 'explanation', weight: 2 });
  if (
    recommendation.test(text2) &&
    comparison.test(text2) &&
    (text2.match(criterionBreak) ?? []).length >= 3
  )
    signals.push({ name: 'recommendation-over-criteria', weight: 3 });
  if (arithmetic.test(text2)) signals.push({ name: 'arithmetic', weight: 2 });
  const numbers = (text2.match(numberToken) ?? []).length;
  if (numbers >= 2 && (calcWord.test(text2) || twoAlternatives.test(text2)))
    signals.push({ name: 'price-decision-with-calculation', weight: 3 });
  if ((context.historyRows ?? 0) >= 8) signals.push({ name: 'long-conversation', weight: 2 });
  return signals;
}

const wordsIn = (text: string): number =>
  text
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0).length;

const sentencesIn = (text: string): number =>
  text
    .split(/[.!?؟\n]+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0).length;

/**
 * Whether the request carries the proof that the cheap path is enough.
 *
 * The default is standard, and light has to be earned: a message that is only a greeting or a
 * thank-you with no ask in it, a reminder, or one short line with at most one ask in it (a short
 * draft, a single fact, one small edit). Everything else that matched no standard or hard signal
 * stays standard, because the cost of sending real work to the smallest model is larger than the
 * cost of sending a greeting to a bigger one.
 */
function lightProof(text: string, asks: number): boolean {
  if (asks === 0 && socialOnly.test(text)) return true;
  if (reminderAsk.test(text)) return true;
  if (conditionalMarker.test(text)) return false;
  return sentencesIn(text) === 1 && asks <= 1 && wordsIn(text) <= 14;
}

/**
 * The class a request falls in: the strongest signal decides, and three points is hard.
 *
 * Standard is the default, and the cheap path has to be earned: a request that matched no standard
 * signal is light only when it proves it is small — a greeting with no ask, a reminder, or one
 * short line. A long request written in words the patterns have never seen therefore lands on
 * standard rather than light, so the worst a request can be under-read by is one class, not two.
 */
export function requestDifficulty(
  text: string,
  context: { historyRows?: number } = {},
): { difficulty: RequestDifficulty; score: number; signals: DifficultySignal[] } {
  const signals = difficultySignals(text, context);
  const score = Math.max(0, ...signals.map((signal) => signal.weight));
  let difficulty: RequestDifficulty = score >= 3 ? 'hard' : score >= 2 ? 'standard' : 'light';
  if (difficulty === 'light' && !lightProof(normaliseText(text), asksIn(text)))
    difficulty = 'standard';
  return { difficulty, score, signals };
}

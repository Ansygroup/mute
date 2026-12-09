/**
 * A save request is only honoured when the memory tool actually ran. Measured on the local server:
 * the model answered "I will save it" and closed the turn without calling memory_learn, so the note
 * was never written. The reply gate refuses that message once with an instruction, and on the second
 * attempt it lets the message through with a line that tells the owner the truth instead of looping.
 */
export const memoryInstruction =
  'Call memory_learn first, or say in your reply that you cannot save.';

const arabic = /[\u0600-\u06FF]/;

export interface MemorySaveInput {
  ownerText: string;
  /** The memory tool returned without an error this turn. */
  saved: boolean;
  /** The memory tool ran and returned an error this turn. */
  failed: boolean;
  /** How many times this turn has already been refused for this. */
  attempts: number;
  /** The language of the reply, when the runtime knows it. */
  replyLanguage?: string;
}

export interface MemorySaveVerdict {
  refuse: boolean;
  instruction?: string;
  /** A line appended to a message that is allowed through because the save did not happen. */
  note?: string;
  attempts: number;
}

const saveIntent = [
  /\bremember (?:this|that|it)\b/i,
  /\bsave (?:this|that|it)\b[^.\n]{0,60}\bmemory\b/i,
  /\b(?:store|keep|note) (?:this|that|it)\b[^.\n]{0,60}\bmemory\b/i,
  /\b(?:permanent|long[- ]term) memory\b/i,
  /\u0627\u062d\u0641\u0638/,
  /\u0627\u0641\u062a\u0643\u0631/,
  /\u0633\u062c\u0644 \u062f\u0647/,
  /\u0630\u0627\u0643\u0631\u0629 \u062f\u0627\u0626\u0645\u0629/,
];

/** The owner asked for something to be kept, in either language the product speaks. */
export function askedToRemember(text: string): boolean {
  return saveIntent.some((pattern) => pattern.test(text));
}

function truthNote(replyLanguage?: string) {
  const arabicReply = replyLanguage
    ? arabic.test(replyLanguage) || /arab/i.test(replyLanguage)
    : false;
  return arabicReply
    ? '\u0645\u0644\u0627\u062d\u0638\u0629: \u0627\u0644\u062d\u0641\u0638 \u0641\u064a \u0627\u0644\u0630\u0627\u0643\u0631\u0629 \u0644\u0645 \u064a\u0643\u062a\u0645\u0644.'
    : 'Note: the save to memory did not complete.';
}

// A reply that says it will save, or that it saved, is the claim this gate exists to stop. When the
// Save did not happen the sentence carrying the claim is dropped, rather than left beside a note
// That contradicts it.
const saveClaim = [
  /سأحفظ/,
  /سوف أحفظ/,
  /تم الحفظ/,
  /حفظت/,
  /\bi (?:will|'ll) save\b/i,
  /\bi saved\b/i,
  /\bsaved to memory\b/i,
  /\bnoted in memory\b/i,
];

export function withoutSaveClaim(text: string) {
  const kept = text
    .split(/(?<=[.؟!۔])\s+|\n+/)
    .filter((sentence) => !saveClaim.some((pattern) => pattern.test(sentence)));
  // An empty result is correct: the whole reply was the claim, and the note carries the truth.
  return kept.join(' ').replace(/\s+/g, ' ').trim();
}

export function memorySaveGate(input: MemorySaveInput): MemorySaveVerdict {
  if (input.saved || !askedToRemember(input.ownerText))
    return { refuse: false, attempts: input.attempts };
  // One correction only. A second pass goes through with the truth, because a stuck turn is worse
  // Than a reply that says the save did not happen.
  if (input.attempts < 1) return { refuse: true, instruction: memoryInstruction, attempts: 1 };
  return { refuse: false, note: truthNote(input.replyLanguage), attempts: input.attempts };
}

/**
 * The gate as a turn holds it: one correction per turn, counted here rather than in a closure, so a
 * retried send on a fresh object still sees the attempt that already happened.
 */
export function memorySaveCounter() {
  let attempts = 0;
  return {
    check(input: Omit<MemorySaveInput, 'attempts'>): MemorySaveVerdict {
      const verdict = memorySaveGate({ ...input, attempts });
      attempts = verdict.attempts;
      return verdict;
    },
    get attempts() {
      return attempts;
    },
  };
}

/**
 * A save request has to reach the model before its first call. Measured on the local server: the
 * reply gate only sees the message after the fact, and by then the model had spent the turn on
 * send_message, so the correction arrived with nothing left to spend on it.
 */
export const memoryFirstLine =
  'رسالة المستخدم دي فيها طلب حفظ. أول نداء أداة في التيرن لازم يكون memory_learn. ممنوع send_message قبلها.';

/** The line to put in front of the model when this turn carries a save request, else nothing. */
export function memoryFirstInstruction(ownerText: string): string {
  return askedToRemember(ownerText) ? memoryFirstLine : '';
}

/**
 * A save request has to be the model's first move, and a prompt line alone does not make it one:
 * measured on the local server, a turn that asked for a save opened with bash while the line sat
 * at the top of the system prompt. So the reply tool is not offered at all until the save ran, and
 * the model cannot spend the turn on sends it will only have to correct.
 */
export function withheldForSave(asked: boolean, saved: boolean): string[] {
  return asked && !saved ? ['send_message'] : [];
}

/**
 * A save turn should not have to look for the tool that saves. Measured on the free tier, where
 * only the core tools are declared: a turn that asked for a save opened with the tool search, and
 * the memory tool arrived on the third and last call. Declaring it from the first call spends
 * that search on the save instead.
 */
export function saveTurnTools(asked: boolean): string[] {
  return asked ? ['memory'] : [];
}

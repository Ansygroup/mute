/**
 * The reply language, decided from the owner's own words instead of inferred by the model.
 *
 * The rule is deliberately arithmetic: count the Arabic letters and the Latin letters in the
 * message, and call it Arabic once Arabic is at least a fifth of them. A name written in
 * Arabic inside an English sentence stays English, and a message with no letters at all
 * decides nothing, so the conversation keeps the language it already had.
 */
export type ReplyLanguage = 'Arabic' | 'English';

/**
 * Kept for the stored preference shape only. There is no language setting in the interface:
 * the interface is English and replies follow the owner's message automatically.
 */
export type PinnedReplyLanguage = 'English';

const arabicScript = /\p{Script=Arabic}/gu;
const latinScript = /\p{Script=Latin}/gu;
const letter = /\p{L}/u;

/** Arabic is the reply language once this share of the message's letters is Arabic. */
export const arabicShare = 0.2;

const englishWords = new Set(
  'the a an and or of to in is are was were what when where who why how please send show open make do does can could would should i you he she we they it this that with for from on at by my your me'.split(
    ' ',
  ),
);
const otherLatinWords = new Set(
  // French, Spanish, Portuguese, German, Italian and Dutch function words. A Latin-script
  // message built from these is not English, and naming it English would force a wrong reply.
  'le la les des une est sont je tu nous vous ils elles merci bonjour avec pour dans que qui el los las una unos es son yo nosotros vosotros ellos gracias hola con para en de o os um uma são eu nós vocês eles obrigado olá com der die das und ist sind ich wir sie danke hallo mit für von den il lo gli uno sono io noi voi loro grazie ciao per het een van ik wij zij dank je hallo met voor aan'.split(
    ' ',
  ),
);

export function detectReplyLanguage(text: string): ReplyLanguage | undefined {
  const letters = [...text].filter((character) => letter.test(character));
  if (letters.length === 0) return undefined;
  const arabic = (text.match(arabicScript) ?? []).filter((character) =>
    letter.test(character),
  ).length;
  const latin = (text.match(latinScript) ?? []).filter((character) =>
    letter.test(character),
  ).length;
  if (arabic / letters.length >= arabicShare) return 'Arabic';
  // Any other script — Cyrillic, Han, Hebrew, Greek, Devanagari, Hangul and the rest — decides
  // nothing here; the generic same-language line carries it, so every language is understood.
  if (latin / letters.length < 0.8) return undefined;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const english = words.filter((word) => englishWords.has(word)).length;
  const other = words.filter((word) => otherLatinWords.has(word)).length;
  if (other > english) return undefined;
  return 'English';
}

/** For every language the arithmetic above does not name: reply in the owner's own language. */
export function sameLanguageLine() {
  return "Reply in the same language as the owner's latest message, whatever language that is.";
}

/** The line that closes the request, after everything the model has already read. */
export function replyLanguageLine(language: ReplyLanguage) {
  return `Reply in ${language} because the owner's latest message is in ${language}.`;
}

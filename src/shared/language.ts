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
 * A reply language the owner can pin in Settings. Only English is offered; the stored column is
 * nullable and a null means Automatic, which decides per message. Adding a value here is the whole
 * change: the column, the null-versus-provided save path and the read path already carry it.
 */
export type PinnedReplyLanguage = 'English';

const arabicScript = /\p{Script=Arabic}/gu;
const latinScript = /\p{Script=Latin}/gu;
const letter = /\p{L}/u;

/** Arabic is the reply language once this share of the message's letters is Arabic. */
export const arabicShare = 0.2;

export function detectReplyLanguage(text: string): ReplyLanguage | undefined {
  const arabic = (text.match(arabicScript) ?? []).filter((character) =>
    letter.test(character),
  ).length;
  const latin = (text.match(latinScript) ?? []).filter((character) =>
    letter.test(character),
  ).length;
  if (arabic + latin === 0) return undefined;
  return arabic / (arabic + latin) >= arabicShare ? 'Arabic' : 'English';
}

/** The line that closes the request, after everything the model has already read. */
export function replyLanguageLine(language: ReplyLanguage) {
  return `Reply in ${language} because the owner's latest message is in ${language}.`;
}

/**
 * The reply language.
 *
 * Mute answers in English. This is not decided from the owner's message and nothing counts
 * letters: the language is one value, kept in one place, so a reply cannot arrive in a language
 * the interface does not have. The stored preference in Settings carries the same value; a null
 * column means the default, which is this one.
 */
export type ReplyLanguage = 'English';

/**
 * A reply language the owner can pin in Settings. It is the same set as ReplyLanguage: adding a
 * value later means adding it here, and the column, the null-versus-provided save path and the
 * read path already carry it.
 */
export type PinnedReplyLanguage = ReplyLanguage;

/** The line that closes the request, after everything the model has already read. */
export function replyLanguageLine(language: ReplyLanguage) {
  return `Reply in ${language}.`;
}

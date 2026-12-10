import { detectReplyLanguage, type ReplyLanguage } from '../../shared/language.ts';

/** How much text is held before the language is decided without punctuation. */
export const languageHoldCharacters = 80;

const sentenceEnd = /[.!?؟…\n]/;

export type LanguageStep = 'wait' | 'release' | 'regenerate' | 'mismatch';

/**
 * What to do with the reply text held so far.
 *
 * The language shows up in the first sentence, so only the first sentence is held: a correct
 * one is released and the rest streams normally, a wrong one asks for one regeneration, and a
 * wrong second attempt is released and marked instead of looping.
 */
export function languageStep(
  buffered: string,
  required: ReplyLanguage | undefined,
  regenerated: boolean,
): LanguageStep {
  if (!required) return 'release';
  if (!sentenceEnd.test(buffered) && buffered.length < languageHoldCharacters) return 'wait';
  if (detectReplyLanguage(buffered) === required) return 'release';
  return regenerated ? 'mismatch' : 'regenerate';
}

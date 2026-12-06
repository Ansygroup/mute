// Which writing system a transcript came back in.
// A transcript in a script the speaker does not use is a failure, not a transcript.
// Short Arabic notes came back as Hindi, Russian or Portuguese.
// The caller retries those with the language pinned instead of delivering them.

export type TranscriptScript = 'arabic' | 'latin' | 'other' | 'none';

const arabic = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const latin = /[A-Za-z\u00C0-\u024F]/;
const letters = /[\p{L}]/u;

export function transcriptScript(text: string): TranscriptScript {
  if (arabic.test(text)) return 'arabic';
  if (latin.test(text)) return 'latin';
  if (letters.test(text)) return 'other';
  return 'none';
}

/**
 * True when the text carries letters in a script that is neither Arabic nor
 * Latin: the signature of a language-detection failure. Empty text and text
 * made only of digits or punctuation are not a wrong language, so they are not
 * retried here.
 */
export function needsArabicRetry(text: string): boolean {
  return transcriptScript(text) === 'other';
}

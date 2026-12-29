// Which writing system a transcript came back in.
// A transcript in a script the speaker does not use is a failure, not a transcript.
// Short Arabic notes came back as Hindi, Russian or Portuguese.
// The caller retries those with the language pinned instead of delivering them.

export type TranscriptScript = 'arabic' | 'latin' | 'other' | 'none';

const arabic = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const latin = /[A-Za-z\u00C0-\u024F]/;
const letters = /[\p{L}]/u;

export function transcriptScript(text: string): TranscriptScript {
  // The dominant script wins, not the first one present: one Arabic word inside
  // a Hindi transcript is still a Hindi transcript, and one Latin product name
  // inside an Arabic note is still Arabic.
  let counts = { arabic: 0, latin: 0, other: 0 };
  for (const char of text) {
    if (arabic.test(char)) counts.arabic++;
    else if (latin.test(char)) counts.latin++;
    else if (letters.test(char)) counts.other++;
  }
  if (!counts.arabic && !counts.latin && !counts.other) return 'none';
  if (counts.arabic >= counts.latin && counts.arabic >= counts.other) return 'arabic';
  if (counts.latin >= counts.other) return 'latin';
  return 'other';
}

/**
 * True when a transcript came back in a script other than the one the speaker
 * uses, so the caller retries with that language pinned. Without a known
 * expected script only the Arabic case is judged, as before: a Latin
 * transcript may be a Latin speaker, and pinning it to Arabic would corrupt it.
 */
export function needsScriptRetry(text: string, expected?: TranscriptScript): boolean {
  const script = transcriptScript(text);
  if (script === 'none') return false;
  return expected ? script !== expected : script === 'other';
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

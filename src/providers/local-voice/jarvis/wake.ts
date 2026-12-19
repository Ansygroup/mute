// The wake word, without a second model.
//
// "يا ميوت" is not in any free wake-word model's vocabulary, and the pre-trained
// openWakeWord models are English and non-commercial. Whisper is already loaded
// for speech, so the wake word is a phrase test on its transcript: normalise the
// Arabic, then accept a near miss ("يا موت", "يا ميت", "hey mute").
const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

export function normalizeArabic(text: string): string {
  return text
    .replace(DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...Array(b.length).fill(0),
  ]);
  for (let j = 1; j <= b.length; j += 1) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1)
    for (let j = 1; j <= b.length; j += 1)
      rows[i]![j] = Math.min(
        rows[i - 1]![j]! + 1,
        rows[i]![j - 1]! + 1,
        rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
  return rows[a.length]![b.length]!;
}

export interface WakeMatch {
  heard: boolean;
  /** What the transcript called the assistant. */
  word?: string;
  distance?: number;
}

/** Names that count as the assistant, and the sounds people actually say. */
const NAMES = ['ميوت', 'موت', 'ميت', 'mute', 'moot'];
const CALLS = ['يا', 'هي', 'hey', 'hi', 'ok'];

/**
 * A wake word is two things: the call ("يا") and the name. Whisper often merges
 * them into one token ("يميوت"), so the merged form is split back before the name
 * is compared, and a name only counts when it is called or stands alone at the
 * start of the utterance.
 */
export function matchWake(transcript: string, extraNames: string[] = []): WakeMatch {
  const tokens = normalizeArabic(transcript).split(' ').filter(Boolean);
  const names = [...NAMES, ...extraNames.map(normalizeArabic)];
  const close = (candidate: string, name: string) =>
    editDistance(candidate, name) <= (name.length <= 4 ? 1 : 2);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const previous = index > 0 ? tokens[index - 1]! : '';
    if (CALLS.includes(previous)) {
      for (const name of names)
        if (close(token, name))
          return { heard: true, word: token, distance: editDistance(token, name) };
    }
    // The merged form: "يميوت" / "ياميوت" is "يا" plus the name. Only at the start
    // of the utterance: anywhere else "يموت" is the verb, not the assistant.
    if (index !== 0) continue;
    for (const prefix of ['يا', 'ي']) {
      if (!token.startsWith(prefix)) continue;
      const rest = token.slice(prefix.length);
      if (rest.length < 3) continue;
      for (const name of names)
        if (close(rest, name))
          return { heard: true, word: token, distance: editDistance(rest, name) };
    }
  }
  return { heard: false };
}

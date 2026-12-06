// Modern Standard Arabic front end: diacritized text to phonemes with a stress
// Feature, for the Arabic tiny-voca text to speech model.
//
// This is a TypeScript port of the reference front end published with the model
// (code/arabic_frontend.py and code/text.py, Apache-2.0). The rules are kept
// Exactly as the reference states them, because the trained network expects the
// Same phoneme inventory and the same stress feature; tests/fixtures/arabic-
// Frontend.json holds the reference output for 42 sentences and the parity test
// Compares this port against it token by token.
//
// The pipeline is: undiacritized text, phrases split at punctuation, a
// Diacritizer, then these rules. A token is one phoneme; geminates are two
// Identical consonant tokens. Stress is a parallel 0/1 feature, not a token.
// Punctuation, word boundaries and the utterance edges are tokens that may last
// Zero frames. `optional` marks case endings inside a phrase: the reference
// Aligner keeps one only when the recording has it, and inference says them all.

const FATHA = '\u064E';
const DAMMA = '\u064F';
const KASRA = '\u0650';
const SUKUN = '\u0652';
const SHADDA = '\u0651';
const FATHATAN = '\u064B';
const DAMMATAN = '\u064C';
const KASRATAN = '\u064D';
const DAGGER = '\u0670';

const MARKS = new Set([FATHA, DAMMA, KASRA, SUKUN, SHADDA, FATHATAN, DAMMATAN, KASRATAN, DAGGER]);
const SHORT = new Map([
  [FATHA, 'a'],
  [DAMMA, 'u'],
  [KASRA, 'i'],
]);
const TANWEEN = new Map([
  [FATHATAN, 'a'],
  [DAMMATAN, 'u'],
  [KASRATAN, 'i'],
]);

const CONS = new Map<string, string>([
  ['ء', 'ʔ'],
  ['أ', 'ʔ'],
  ['إ', 'ʔ'],
  ['ؤ', 'ʔ'],
  ['ئ', 'ʔ'],
  ['ب', 'b'],
  ['ت', 't'],
  ['ث', 'θ'],
  ['ج', 'dʒ'],
  ['ح', 'ħ'],
  ['خ', 'x'],
  ['د', 'd'],
  ['ذ', 'ð'],
  ['ر', 'r'],
  ['ز', 'z'],
  ['س', 's'],
  ['ش', 'ʃ'],
  ['ص', 'sˤ'],
  ['ض', 'dˤ'],
  ['ط', 'tˤ'],
  ['ظ', 'ðˤ'],
  ['ع', 'ʕ'],
  ['غ', 'ɣ'],
  ['ف', 'f'],
  ['ق', 'q'],
  ['ك', 'k'],
  ['ل', 'l'],
  ['م', 'm'],
  ['ن', 'n'],
  ['ه', 'h'],
  ['و', 'w'],
  ['ي', 'j'],
  ['ة', 't'],
]);
const SUN = new Set([...'تثدذرزسشصضطظلن']);
const EMPHATIC = new Set(['sˤ', 'dˤ', 'tˤ', 'ðˤ', 'q', 'lˤ']);
const BACKING_BEFORE = new Set(['x', 'ɣ', 'r']);
export const VOWELS = new Set(['a', 'i', 'u', 'aː', 'iː', 'uː', 'ɑ', 'ɑː']);
const LONG = new Set(['aː', 'iː', 'uː', 'ɑː']);
const PAUSE_PUNCT = '،,.؟?!:;؛…';

// Words whose spelling hides a long vowel (written without the dagger alif) or
// That are irregular.
const LEXICON = new Map<string, string>([
  ['هذا', 'haːðaː'],
  ['هذه', 'haːðihi'],
  ['هذان', 'haːðaːni'],
  ['هذين', 'haːðajni'],
  ['هؤلاء', 'haːʔulaːʔi'],
  ['ذلك', 'ðaːlika'],
  ['ذلكم', 'ðaːlikum'],
  ['تلك', 'tilka'],
  ['لكن', 'laːkin'],
  ['لكنه', 'laːkinnahu'],
  ['لكنها', 'laːkinnahaː'],
  ['لكنني', 'laːkinnaniː'],
  ['لكني', 'laːkinniː'],
  ['أولئك', 'ʔulaːʔika'],
  ['هكذا', 'haːkaðaː'],
  ['الله', 'ʔallˤaːh'],
  ['والله', 'wallˤaːhi'],
  ['بالله', 'billaːhi'],
  ['لله', 'lillaːhi'],
  ['الرحمن', 'ʔarraħmaːn'],
  ['إله', 'ʔilaːh'],
  ['طه', 'tˤaːhaː'],
  ['داود', 'daːwuːd'],
  ['عمرو', 'ʕamr'],
  ['مئة', 'miʔa'],
  ['مائة', 'miʔa'],
]);

export interface Phone {
  p: string;
  /** Word index in the utterance, -1 for a boundary or punctuation token. */
  word: number;
  stress: number;
  /** A case ending inside a phrase, which the aligner may drop. */
  optional: boolean;
}

export interface Phonemized {
  /** The diacritized phrases the model read. */
  phrases: string[];
  phones: Phone[];
}

type Letter = [string, Set<string>];

/** Remove tatweel and characters that are not speech, and collapse spaces. */
export function normalize(text: string): string {
  let value = text.normalize('NFC').replace(/\u0640/g, '');
  value = value.replace(/["'«»“”()[\]{}<>*_~`]/g, ' ');
  value = value.replace(/\s*-\s*/g, ' ');
  return value.replace(/\s+/g, ' ').trim();
}

/** Split at pause punctuation. The mark is the closing punctuation or ''. */
export function splitPhrases(text: string): { phrase: string; punct: string }[] {
  const parts = normalize(text).split(new RegExp(`([${PAUSE_PUNCT}]+)`));
  const out: { phrase: string; punct: string }[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const phrase = (parts[index] ?? '').trim();
    const marks = parts[index + 1] ?? '';
    const punct = marks ? marks[0]! : '';
    if (phrase) out.push({ phrase, punct });
    else if (punct && out.length) {
      const last = out[out.length - 1]!;
      out[out.length - 1] = { phrase: last.phrase, punct: last.punct || punct };
    }
  }
  return out;
}

/** Letters with the marks that follow each one. */
export function letters(word: string): Letter[] {
  const out: Letter[] = [];
  for (const character of word) {
    if (MARKS.has(character) && out.length) out[out.length - 1]![1].add(character);
    else if ((character >= '\u0621' && character <= '\u064A') || character === '\u0671')
      out.push([character, new Set()]);
  }
  return out;
}

export function stripMarks(value: string): string {
  return [...value].filter((character) => !MARKS.has(character)).join('');
}

const LEXICON_PHONE = /dʒ|sˤ|dˤ|tˤ|ðˤ|lˤ|[a-zʔʕħθðʃɣχ]ː?/g;

function shortVowel(marks: Set<string>, fallback: string): string {
  for (const [mark, vowel] of SHORT) if (marks.has(mark)) return vowel;
  return fallback;
}

function tanweenVowel(marks: Set<string>): string | undefined {
  for (const [mark, vowel] of TANWEEN) if (marks.has(mark)) return vowel;
  return;
}

function firstShort(marks: Set<string>): string | undefined {
  for (const [mark, vowel] of SHORT) if (marks.has(mark)) return vowel;
  return;
}

/** Phones of one diacritized word, with its optional flags and wasl flag. */
export function wordPhones(
  word: string,
  firstInPhrase: boolean,
  lastInPhrase: boolean,
): { phones: [string, boolean][]; wasl: boolean } {
  const bare = stripMarks(word);
  const known = LEXICON.get(bare);
  if (known !== undefined) {
    let sequence: string[] = known.match(LEXICON_PHONE) ?? [];
    if (bare.startsWith('ال') && !firstInPhrase) sequence = sequence.slice(2);
    const last = known[known.length - 1] ?? '';
    if (!lastInPhrase && 'aiu'.includes(last) && sequence.length > 1)
      return {
        phones: sequence.map(
          (phone, index) => [phone, index === sequence.length - 1] as [string, boolean],
        ),
        wasl: bare.startsWith('ال'),
      };
    return {
      phones: sequence.map((phone) => [phone, false] as [string, boolean]),
      wasl: bare.startsWith('ال'),
    };
  }
  const list = letters(word);
  if (!list.length) return { phones: [], wasl: false };
  const out: [string, boolean][] = [];
  let wasl = false;
  let index = 0;
  // Proclitics before a definite article: و ف ب ك ل followed by ال.
  const pro: Letter[] = [];
  while (
    index < list.length - 2 &&
    'وفبك'.includes(list[index]![0]) &&
    list[index + 1]![0] === 'ا' &&
    list[index + 2]![0] === 'ل' &&
    index === 0
  ) {
    pro.push(list[index]!);
    index += 1;
    break;
  }
  let articleL = false;
  if (
    index === 0 &&
    list.length > 2 &&
    list[0]![0] === 'ل' &&
    list[1]![0] === 'ل' &&
    !list[0]![1].has(SUKUN)
  ) {
    // لل is li plus the article's l.
    out.push(['l', false], ['i', false]);
    index = 1;
    articleL = true;
  }
  for (const [letter, marks] of pro)
    out.push(
      [CONS.get(letter)!, false],
      [
        shortVowel(marks, letter === 'ب' ? KASRA : FATHA) === 'i'
          ? 'i'
          : shortVowel(marks, letter === 'ب' ? 'i' : 'a'),
        false,
      ],
    );
  if (
    !articleL &&
    index < list.length - 1 &&
    (list[index]![0] === 'ا' || list[index]![0] === 'ٱ') &&
    list[index + 1]![0] === 'ل'
  ) {
    const next = index + 2 < list.length ? list[index + 2]![0] : '';
    if (!pro.length) {
      wasl = true;
      if (firstInPhrase) out.push(['ʔ', false], ['a', false]);
    }
    // Skip the alif.
    index += 1;
    if (SUN.has(next)) {
      // The l is silent and the sun letter carries the shadda.
      index += 1;
      if (list[index]![0] !== 'ل' && !list[index]![1].has(SHADDA)) list[index]![1].add(SHADDA);
    } else {
      out.push(['l', false]);
      index += 1;
    }
  } else if (articleL) {
    index = 1;
    const next = list.length > 2 ? list[2]![0] : '';
    if (SUN.has(next) && next !== 'ل') {
      index = 2;
      if (!list[2]![1].has(SHADDA)) list[2]![1].add(SHADDA);
    } else {
      out.push(['l', false]);
      index = 2;
    }
  } else if (index === 0 && (list[0]![0] === 'ا' || list[0]![0] === 'ٱ')) {
    // Other hamzat al-wasl: verbs, ism, ibn and the like.
    wasl = true;
    const vowel = firstShort(list[0]![1]) ?? 'i';
    if (firstInPhrase) out.push(['ʔ', false], [vowel, false]);
    index = 1;
  }
  const length = list.length;
  while (index < length) {
    const [character, marks] = list[index]!;
    const last = index === length - 1;
    const next = index + 1 < length ? list[index + 1]! : undefined;
    const previous = out.length ? out[out.length - 1]![0] : '';
    if (character === 'ا') {
      if (previous === 'a' || previous === 'ɑ') out[out.length - 1] = ['aː', false];
      else if (index === length - 1 && length > 1 && list[index - 1]![0] === 'و') {
        // Silent alif after the plural waw, as in كتبوا.
      } else if (index ? list[index - 1]![1].has(FATHATAN) : false) {
        // Fathatan already said the vowel.
      } else out.push(['aː', false]);
      index += 1;
      continue;
    }
    if (character === 'آ') {
      out.push(['ʔ', false], ['aː', false]);
      index += 1;
      continue;
    }
    if (character === 'ى') {
      if (previous === 'a' || previous === 'ɑ' || !previous) {
        if (out.length) out[out.length - 1] = ['aː', false];
        else out.push(['aː', false]);
      } else if (previous === 'i') out[out.length - 1] = ['iː', false];
      else out.push(['aː', false]);
      index += 1;
      continue;
    }
    if (
      (character === 'و' || character === 'ي') &&
      ![...SHORT.keys(), ...TANWEEN.keys(), SHADDA].some((mark) => marks.has(mark))
    ) {
      const long = character === 'و' ? ['u', 'uː'] : ['i', 'iː'];
      if (previous === long[0]) {
        out[out.length - 1] = [long[1]!, false];
        index += 1;
        continue;
      }
      if ((previous === 'a' || previous === 'ɑ') && marks.has(SUKUN)) {
        out.push([CONS.get(character)!, false]);
        index += 1;
        continue;
      }
      if (
        (!previous || VOWELS.has(previous)) &&
        !marks.has(SUKUN) &&
        marks.size === 0 &&
        !VOWELS.has(previous)
      ) {
        out.push([long[1]!, false]);
        index += 1;
        continue;
      }
    }
    let consonant: string | undefined;
    if (character === 'ة') {
      if (lastInPhrase) {
        // Pausal: the ta marbuta is not pronounced as a t.
        index += 1;
        continue;
      }
      consonant = 't';
    } else consonant = CONS.get(character);
    if (consonant === undefined) {
      index += 1;
      continue;
    }
    out.push([consonant, false]);
    if (
      (character === 'أ' || character === 'إ') &&
      ![...SHORT.keys(), ...TANWEEN.keys(), SUKUN].some((mark) => marks.has(mark)) &&
      next !== undefined &&
      !'اوي'.includes(next[0])
    )
      marks.add(character === 'إ' ? KASRA : FATHA);
    if (marks.has(SHADDA)) out.push([consonant, false]);
    if (marks.has(DAGGER)) out.push(['aː', false]);
    const tanween = tanweenVowel(marks);
    const short = firstShort(marks);
    if (tanween) {
      if (lastInPhrase) {
        if (tanween === 'a' && character !== 'ة') out.push(['aː', false]);
      } else out.push([tanween, true], ['n', true]);
    } else if (short) {
      // A final short vowel is dropped at a pause.
      if (!(last && lastInPhrase)) out.push([short, last]);
    }
    index += 1;
  }
  return { phones: out, wasl };
}

/** Back a and aː next to an emphatic, or after x, ɣ and r. */
export function emphasis(sequence: string[]): string[] {
  const out = [...sequence];
  for (let index = 0; index < out.length; index += 1) {
    const phone = out[index]!;
    if (phone !== 'a' && phone !== 'aː') continue;
    const previous = index ? out[index - 1]! : '';
    const next = index + 1 < out.length ? out[index + 1]! : '';
    if (EMPHATIC.has(previous) || BACKING_BEFORE.has(previous) || EMPHATIC.has(next))
      out[index] = phone === 'a' ? 'ɑ' : 'ɑː';
  }
  return out;
}

/** Index of the stressed vowel of one word, by MSA syllable weight. */
export function syllableStress(phones: string[]): number | null {
  const vowels = phones.flatMap((phone, index) => (VOWELS.has(phone) ? [index] : []));
  if (!vowels.length) return null;
  const syllables: { index: number; weight: number }[] = [];
  for (let position = 0; position < vowels.length; position += 1) {
    const index = vowels[position]!;
    const coda =
      position + 1 < vowels.length
        ? Math.max(vowels[position + 1]! - index - 2, 0)
        : Math.max(phones.length - index - 1, 0);
    const long = LONG.has(phones[index]!);
    const weight = !long && coda === 0 ? 1 : (long ? 1 : 0) + coda === 1 ? 2 : 3;
    syllables.push({ index, weight });
  }
  if (syllables.length === 1) return syllables[0]!.index;
  if (syllables[syllables.length - 1]!.weight === 3) return syllables[syllables.length - 1]!.index;
  if (syllables[syllables.length - 2]!.weight >= 2 || syllables.length === 2)
    return syllables[syllables.length - 2]!.index;
  return syllables[syllables.length - 3]!.index;
}

const HELPING_U = new Set(['هم', 'أنتم', 'لكم', 'عليهم', 'بكم', 'منهم']);

/** Text to phones. `diacritized` is the diacritizer's output for each phrase. */
export function phonemize(text: string, diacritized: string[]): Phonemized {
  const parts = splitPhrases(text);
  const phones: Phone[] = [{ p: '^', word: -1, stress: 0, optional: false }];
  let wordIndex = 0;
  parts.forEach((part, position) => {
    const phrase = diacritized[position] ?? '';
    const words = phrase.split(/\s+/).filter(Boolean);
    const perWord: { phones: [string, boolean][]; wasl: boolean }[] = words.map((word, index) =>
      wordPhones(word, index === 0, index === words.length - 1),
    );
    // Elision across words: wasl after a long vowel shortens it, and after a
    // Consonant adds a helping vowel.
    for (let index = 1; index < perWord.length; index += 1) {
      const current = perWord[index]!;
      const previous = perWord[index - 1]!;
      if (!current.wasl || !previous.phones.length) continue;
      const lastPhone = previous.phones[previous.phones.length - 1]!;
      if (LONG.has(lastPhone[0]))
        previous.phones[previous.phones.length - 1] = [
          ({ aː: 'a', iː: 'i', uː: 'u', ɑː: 'ɑ' } as Record<string, string>)[lastPhone[0]]!,
          false,
        ];
      else if (!VOWELS.has(lastPhone[0])) {
        const bare = stripMarks(words[index - 1] ?? '');
        const helper = HELPING_U.has(bare) ? 'u' : bare === 'من' ? 'a' : 'i';
        previous.phones.push([helper, false]);
      } else if (lastPhone[1]) previous.phones[previous.phones.length - 1] = [lastPhone[0], false];
    }
    // The dark lām only in الله, after a kasra.
    for (let index = 1; index < perWord.length; index += 1) {
      const previous = perWord[index - 1]!;
      if (stripMarks(words[index] ?? '') !== 'الله' || !previous.phones.length) continue;
      if (previous.phones[previous.phones.length - 1]![0] !== 'i') continue;
      perWord[index]!.phones = perWord[index]!.phones.map(([phone, optional]) => [
        phone === 'lˤ' ? 'l' : phone,
        optional,
      ]);
    }
    perWord.forEach((entry, wordPosition) => {
      if (!entry.phones.length) return;
      const sounds = emphasis(entry.phones.map(([phone]) => phone));
      const stressed = syllableStress(sounds);
      if (wordPosition) phones.push({ p: ' ', word: -1, stress: 0, optional: false });
      sounds.forEach((phone, index) => {
        phones.push({
          p: phone,
          word: wordIndex,
          stress: index === stressed ? 1 : 0,
          optional: entry.phones[index]?.[1] ?? false,
        });
      });
      wordIndex += 1;
    });
    phones.push({ p: part.punct || ' ', word: -1, stress: 0, optional: false });
  });
  if (phones[phones.length - 1]!.p === ' ') phones.pop();
  phones.push({ p: '$', word: -1, stress: 0, optional: false });
  return { phrases: diacritized, phones };
}

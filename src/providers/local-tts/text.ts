// Token layer for the Arabic tiny-voca model: phones to the model's own symbol
// Ids, with the punctuation clean-up the reference front end applies.
//
// The inventory and its order come from the model, and the order is part of the
// Checkpoint: changing it invalidates the weights. So the list is built from the
// Same rule the reference uses and a test compares it against the model's
// Model.json, and against the reference fixture, before any audio is made.

import { VOWELS, phonemize, type Phonemized } from './arabic.ts';

export const PAD = '<pad>';
export const BOS = '<bos>';
export const EOS = '<eos>';
export const SP = '<sp>';
export const UNK = '<unk>';
const SPECIALS = [PAD, BOS, EOS, SP, UNK];
const PUNCTUATION = [',', '.', '?', '!', ';', ':', '…'];

const PUNCT_MAP = new Map([
  ['،', ','],
  [',', ','],
  ['.', '.'],
  ['؟', '?'],
  ['?', '?'],
  ['!', '!'],
  ['؛', ';'],
  [';', ';'],
  [':', ':'],
  ['…', '…'],
]);

// The consonants, sorted, then the vowels. This mirrors CONSONANTS + VOWELS in
// The reference front end, and the reference sorts by code point.
const CONSONANTS = [
  'ʔ',
  'b',
  'd',
  'dʒ',
  'dˤ',
  'f',
  'h',
  'j',
  'k',
  'l',
  'lˤ',
  'm',
  'n',
  'q',
  'r',
  's',
  'sˤ',
  't',
  'tˤ',
  'w',
  'x',
  'z',
  'ð',
  'ðˤ',
  'ħ',
  'ɣ',
  'ʃ',
  'ʕ',
  'θ',
].sort();
const VOWEL_ORDER = ['a', 'i', 'u', 'aː', 'iː', 'uː', 'ɑ', 'ɑː'];
export const PHONES = [...CONSONANTS, ...VOWEL_ORDER];
export const SYMBOLS = [...SPECIALS, ...PUNCTUATION, ...PHONES];
export const SYMBOL_TO_ID = new Map(SYMBOLS.map((symbol, index) => [symbol, index]));
const PHONE_SET = new Set(PHONES);

export interface Tokens {
  /** The diacritized phrases the model read, for the owner-side record. */
  phrases: string[];
  symbols: string[];
  ids: number[];
  stress: number[];
  optional: number[];
}

/** Phones for one diacritized text, or null when there is nothing to say. */
export function tokenize(text: string, diacritized: string[]): Tokens | null {
  const result: Phonemized = phonemize(text, diacritized);
  const symbols: string[] = [];
  const stress: number[] = [];
  const optional: number[] = [];
  for (const phone of result.phones) {
    const symbol =
      phone.p === '^'
        ? BOS
        : phone.p === '$'
          ? EOS
          : phone.p === ' '
            ? SP
            : phone.word < 0
              ? (PUNCT_MAP.get(phone.p) ?? ',')
              : phone.p;
    if (
      PUNCTUATION.includes(symbol) &&
      symbols.length &&
      PUNCTUATION.includes(symbols[symbols.length - 1]!)
    )
      continue;
    if (PUNCTUATION.includes(symbol) && symbols[symbols.length - 1] === SP) {
      symbols.pop();
      stress.pop();
      optional.pop();
    }
    symbols.push(symbol);
    stress.push(phone.stress);
    optional.push(phone.optional ? 1 : 0);
  }
  if (!symbols.some((symbol) => PHONE_SET.has(symbol))) return null;
  const ids = symbols.map((symbol) => SYMBOL_TO_ID.get(symbol)!);
  return { phrases: result.phrases, symbols, ids, stress, optional };
}

/** Whether the inventory this build uses is the one the checkpoint was trained with. */
export function symbolsMatchModel(modelSymbols: readonly string[]): boolean {
  return (
    modelSymbols.length === SYMBOLS.length &&
    modelSymbols.every((symbol, index) => symbol === SYMBOLS[index])
  );
}

export { VOWELS };

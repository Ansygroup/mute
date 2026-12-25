/**
 * Deterministic reply-locale check: does the draft's writing script match the
 * script the requested locale is written in?
 *
 * Pure arithmetic, no model and no language identification. That boundary is
 * deliberate and is also the limit: locales that share a script cannot be
 * told apart here (Arabic-script Persian passes an `ar` request, Latin-script
 * French passes an `en` request). What this catches is the clear failure —
 * a reply in a wholly different script than the one asked for — for every
 * locale in the table, Arabic being one locale among all. Layout direction
 * is not judged: this module never asks for RTL or LTR presentation.
 *
 * Verdicts: `match` (expected script dominates), `mismatch` (a different
 * script dominates and the expected one is marginal), and `undetermined`
 * (too few letters, a genuinely mixed draft, or a locale outside the
 * table). Callers fail open on `undetermined` and act only on `mismatch`,
 * so a short "OK", a code block, or a quoted foreign name never blocks a
 * reply on its own.
 */

export type LocaleVerdict = 'match' | 'mismatch' | 'undetermined';

export interface ReplyLocaleCheck {
  verdict: LocaleVerdict;
  /** The requested locale as given, e.g. `ar-EG`. */
  requestedLocale: string;
  /** Scripts the requested locale is written in; empty when unknown. */
  expectedScripts: string[];
  /** Letters counted after code and URLs are stripped. */
  letters: number;
  /** Share of counted letters per script, 0..1, only scripts present. */
  shares: Record<string, number>;
  /** Machine-readable reason: `expected_dominant`, `other_dominant`,
   * `too_few_letters`, `mixed_scripts`, or `unknown_locale`. */
  reason: string;
}

/** Below this many letters a draft carries no reliable script signal. */
export const LOCALE_MIN_LETTERS = 4;
/** Expected-script share at or above which the draft counts as matching. */
export const LOCALE_MATCH_SHARE = 0.6;
/** Expected share at or below which a dominant other script is a mismatch. */
export const LOCALE_MISMATCH_MAX_EXPECTED = 0.25;

const SCRIPTS = [
  'Arabic',
  'Armenian',
  'Bengali',
  'Cyrillic',
  'Devanagari',
  'Ethiopic',
  'Georgian',
  'Greek',
  'Gujarati',
  'Gurmukhi',
  'Han',
  'Hangul',
  'Hebrew',
  'Hiragana',
  'Kannada',
  'Katakana',
  'Khmer',
  'Lao',
  'Latin',
  'Malayalam',
  'Mongolian',
  'Myanmar',
  'Sinhala',
  'Tamil',
  'Telugu',
  'Thai',
  'Tibetan',
] as const;

const SCRIPT_RE: Record<string, RegExp> = Object.fromEntries(
  SCRIPTS.map((s) => [s, new RegExp(`\\p{Script=${s}}`, 'u')]),
);
const LETTER_RE = /\p{L}/u;

/** Primary language subtag -> scripts that language is ordinarily written in. */
const LOCALE_SCRIPTS: Record<string, string[]> = {
  ar: ['Arabic'],
  fa: ['Arabic'],
  ur: ['Arabic'],
  ps: ['Arabic'],
  ug: ['Arabic'],
  sd: ['Arabic', 'Devanagari'],
  ku: ['Arabic', 'Latin'],
  az: ['Latin', 'Cyrillic', 'Arabic'],
  kk: ['Cyrillic', 'Latin', 'Arabic'],
  uz: ['Latin', 'Cyrillic'],
  sr: ['Cyrillic', 'Latin'],
  en: ['Latin'],
  fr: ['Latin'],
  de: ['Latin'],
  es: ['Latin'],
  pt: ['Latin'],
  it: ['Latin'],
  nl: ['Latin'],
  sv: ['Latin'],
  da: ['Latin'],
  nb: ['Latin'],
  nn: ['Latin'],
  no: ['Latin'],
  fi: ['Latin'],
  pl: ['Latin'],
  cs: ['Latin'],
  sk: ['Latin'],
  hr: ['Latin'],
  sl: ['Latin'],
  hu: ['Latin'],
  ro: ['Latin'],
  tr: ['Latin'],
  id: ['Latin'],
  ms: ['Latin'],
  vi: ['Latin'],
  sw: ['Latin'],
  tl: ['Latin'],
  fil: ['Latin'],
  et: ['Latin'],
  lv: ['Latin'],
  lt: ['Latin'],
  sq: ['Latin'],
  bs: ['Latin'],
  ru: ['Cyrillic'],
  uk: ['Cyrillic'],
  bg: ['Cyrillic'],
  mk: ['Cyrillic'],
  be: ['Cyrillic'],
  ky: ['Cyrillic'],
  tg: ['Cyrillic'],
  mn: ['Cyrillic', 'Mongolian'],
  el: ['Greek'],
  he: ['Hebrew'],
  yi: ['Hebrew'],
  hi: ['Devanagari'],
  mr: ['Devanagari'],
  ne: ['Devanagari'],
  bn: ['Bengali'],
  as: ['Bengali'],
  ta: ['Tamil'],
  te: ['Telugu'],
  kn: ['Kannada'],
  ml: ['Malayalam'],
  gu: ['Gujarati'],
  pa: ['Gurmukhi'],
  th: ['Thai'],
  lo: ['Lao'],
  km: ['Khmer'],
  my: ['Myanmar'],
  am: ['Ethiopic'],
  ti: ['Ethiopic'],
  ka: ['Georgian'],
  hy: ['Armenian'],
  bo: ['Tibetan'],
  si: ['Sinhala'],
  zh: ['Han'],
  ja: ['Han', 'Hiragana', 'Katakana'],
  ko: ['Hangul', 'Han'],
};

/** BCP 47 script subtag -> script, when the locale names one explicitly. */
const SCRIPT_SUBTAGS: Record<string, string> = {
  arab: 'Arabic',
  armn: 'Armenian',
  beng: 'Bengali',
  cyrl: 'Cyrillic',
  deva: 'Devanagari',
  ethi: 'Ethiopic',
  geor: 'Georgian',
  grek: 'Greek',
  gujr: 'Gujarati',
  guru: 'Gurmukhi',
  hani: 'Han',
  hans: 'Han',
  hant: 'Han',
  hang: 'Hangul',
  hebr: 'Hebrew',
  hira: 'Hiragana',
  knda: 'Kannada',
  kana: 'Katakana',
  khmr: 'Khmer',
  laoo: 'Lao',
  latn: 'Latin',
  mlym: 'Malayalam',
  mong: 'Mongolian',
  mymr: 'Myanmar',
  sinh: 'Sinhala',
  taml: 'Tamil',
  telu: 'Telugu',
  thai: 'Thai',
  tibt: 'Tibetan',
};

/** Expected scripts for a locale tag, or [] when the locale is not tabled. */
/** Map the detected reply language ('Arabic' | 'English') to the locale the gate checks. */
export function requestedLocaleForReplyLanguage(language: string | undefined): string | undefined {
  if (language === 'Arabic') return 'ar';
  if (language === 'English') return 'en';
  return undefined;
}

export function expectedScriptsForLocale(locale: string): string[] {
  const parts = locale.trim().toLowerCase().split(/[-_]/).filter(Boolean);
  if (parts.length === 0) return [];
  for (const part of parts.slice(1)) {
    const script = SCRIPT_SUBTAGS[part];
    if (script) return [script];
  }
  return LOCALE_SCRIPTS[parts[0]] ?? [];
}

/** Code, URLs and addresses carry no reply-language signal; drop them. */
function proseOnly(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, ' ');
}

export function scriptShares(text: string): { letters: number; shares: Record<string, number> } {
  const counts: Record<string, number> = {};
  let letters = 0;
  for (const ch of proseOnly(text)) {
    if (!LETTER_RE.test(ch)) continue;
    letters++;
    for (const script of SCRIPTS) {
      if (SCRIPT_RE[script].test(ch)) {
        counts[script] = (counts[script] ?? 0) + 1;
        break;
      }
    }
  }
  const shares: Record<string, number> = {};
  for (const [script, n] of Object.entries(counts)) shares[script] = n / letters;
  return { letters, shares };
}

export function verifyReplyLocale(text: string, requestedLocale: string): ReplyLocaleCheck {
  const expectedScripts = expectedScriptsForLocale(requestedLocale);
  const { letters, shares } = scriptShares(text);
  const base = { requestedLocale, expectedScripts, letters, shares };
  if (expectedScripts.length === 0)
    return { ...base, verdict: 'undetermined', reason: 'unknown_locale' };
  if (letters < LOCALE_MIN_LETTERS)
    return { ...base, verdict: 'undetermined', reason: 'too_few_letters' };
  const expected = expectedScripts.reduce((sum, s) => sum + (shares[s] ?? 0), 0);
  if (expected >= LOCALE_MATCH_SHARE)
    return { ...base, verdict: 'match', reason: 'expected_dominant' };
  const otherDominant = Object.entries(shares).some(
    ([s, share]) => !expectedScripts.includes(s) && share >= LOCALE_MATCH_SHARE,
  );
  if (expected <= LOCALE_MISMATCH_MAX_EXPECTED && otherDominant)
    return { ...base, verdict: 'mismatch', reason: 'other_dominant' };
  return { ...base, verdict: 'undetermined', reason: 'mixed_scripts' };
}

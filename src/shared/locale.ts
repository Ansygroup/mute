/**
 * Locale foundation for Mute in every language.
 *
 * Direction decision (Ansy, 2026-12-25): LTR layout only. Locales change
 * language, formatting and text; they never mirror the layout, so `dir` is
 * always 'ltr' here and no RTL work is built on top of this module.
 *
 * Axes stay independent: uiLocale (this module), formattingLocale (dates and
 * numbers, defaults to the UI locale), conversationLanguage (model-detected,
 * untouched here), timeZone/hourCycle (existing preferences, untouched).
 */

export const supportedLocales = ['en', 'ar', 'es', 'fr'] as const;
export type SupportedLocale = (typeof supportedLocales)[number];

/** Pseudo-locale for QA only; never offered to users. */
export const pseudoLocale = 'en-XA';

export interface ResolvedLocale {
  /** BCP 47 tag to put on <html lang>, e.g. 'ar-EG'. */
  lang: string;
  /** Catalog locale that will actually load, e.g. 'ar'. */
  catalog: SupportedLocale;
  /** Always 'ltr' by product decision; see header. */
  dir: 'ltr';
}

function parseTag(value: string): Intl.Locale | null {
  try {
    return new Intl.Locale(value);
  } catch {
    return null;
  }
}

/** Fallback chain for a tag: 'ar-EG' -> ['ar-EG', 'ar', 'en']. Never throws. */
export function localeFallbacks(value: string | null | undefined): string[] {
  const parsed = value ? parseTag(value) : null;
  if (!parsed) return ['en'];
  const chain = [parsed.toString()];
  if (parsed.language && parsed.language !== chain[0]) chain.push(parsed.language);
  if (!chain.includes('en')) chain.push('en');
  return chain;
}

export function isSupportedLocale(value: string | null | undefined): value is SupportedLocale {
  return !!value && (supportedLocales as readonly string[]).includes(value);
}

/**
 * Resolve the UI locale from a saved preference or the browser's list.
 * Unknown or invalid input falls back to English; this never throws and
 * never changes layout direction.
 */
export function resolveUiLocale(input?: string | readonly string[] | null): ResolvedLocale {
  const candidates = typeof input === 'string' ? [input] : [...(input ?? [])];
  for (const candidate of candidates) {
    const parsed = parseTag(candidate);
    if (!parsed) continue;
    if (isSupportedLocale(parsed.language)) {
      return { lang: parsed.toString(), catalog: parsed.language, dir: 'ltr' };
    }
  }
  return { lang: 'en', catalog: 'en', dir: 'ltr' };
}

/**
 * Formatting locale for Intl dates/numbers. English keeps today's
 * region behaviour (`en-GB` by default); other UI locales format as
 * themselves instead of being re-wrapped as English.
 */
export function formattingLocaleFor(ui: ResolvedLocale, region?: string | null): string {
  const candidate = ui.catalog === 'en' ? `en-${region ?? 'GB'}` : ui.lang;
  try {
    return new Intl.DateTimeFormat(candidate).resolvedOptions().locale;
  } catch {
    return 'en-GB';
  }
}

/** Apply lang/dir to a document. dir stays 'ltr' for every locale. */
export function applyDocumentLocale(
  doc: { documentElement: { lang: string; dir: string } },
  locale: ResolvedLocale,
) {
  doc.documentElement.lang = locale.lang;
  doc.documentElement.dir = locale.dir;
}

const accents: Record<string, string> = {
  a: 'à',
  e: 'è',
  i: 'ï',
  o: 'ö',
  u: 'ü',
  A: 'À',
  E: 'È',
  I: 'Ï',
  O: 'Ö',
  U: 'Ü',
};

/**
 * Deterministic pseudo-localization (en-XA): accents vowels and expands
 * length by ~40% so hardcoded strings and fixed-width layout show up in QA.
 * Placeholders ({name}) and tags (<0>...</0>) pass through untouched.
 * scripts/i18n-check.mjs carries the same transform for catalog checks;
 * tests/locale.test.ts pins the two together.
 */
export function pseudoLocalize(text: string): string {
  const expanded = text.replace(/(\{[^}]+\}|<[^>]+>)|([aeiouAEIOU])/g, (match, keep, vowel) =>
    keep ? keep : accents[vowel as string],
  );
  const pad = Math.ceil(text.length * 0.4);
  return `[${expanded}${'·'.repeat(pad)}]`;
}

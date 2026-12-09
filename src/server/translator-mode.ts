/**
 * The stored setting for the live translator mode.
 *
 * The owner turns the mode on before a call and picks the two languages, so a wrong value has to be
 * refused at the moment it is saved instead of showing up mid-conversation as a mode that translates
 * nothing. The read side never throws: a stored state that no longer makes sense reads as off, with
 * the languages it still carries, so a call can start rather than fail.
 */

export interface TranslatorMode {
  enabled: boolean;
  /** Language the owner speaks and hears. */
  ownerLanguage: string;
  /** Language the client speaks and hears. */
  clientLanguage: string;
}

export type TranslatorModeInput = TranslatorMode;

export type TranslatorModeWrite = { ok: true; state: string } | { ok: false; reason: string };

/** The pair a fresh install starts with, which is the pair the owner actually uses. */
export const translatorModeDefaults: TranslatorMode = {
  enabled: false,
  ownerLanguage: 'ar',
  clientLanguage: 'en',
};

const tag = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

const isTag = (value: string) => tag.test(value.trim());

/** The language without its region, so `en` and `en-US` count as the same language. */
const base = (value: string) => value.trim().toLowerCase().split('-')[0];

export function writeTranslatorMode(input: TranslatorModeInput): TranslatorModeWrite {
  const mode: TranslatorMode = {
    enabled: input.enabled === true,
    ownerLanguage: String(input.ownerLanguage ?? '').trim(),
    clientLanguage: String(input.clientLanguage ?? '').trim(),
  };
  // Turning the mode off is always allowed: the languages stay for the next call.
  if (!mode.enabled) return { ok: true, state: JSON.stringify(mode) };
  for (const [side, value] of [
    ['owner', mode.ownerLanguage],
    ['client', mode.clientLanguage],
  ] as const) {
    if (!isTag(value)) {
      return {
        ok: false,
        reason: `the ${side} language has to be a language tag such as ar-EG or en, not "${value}"`,
      };
    }
  }
  if (base(mode.ownerLanguage) === base(mode.clientLanguage)) {
    return {
      ok: false,
      reason: 'the two sides are the same language, so there would be nothing to translate',
    };
  }
  return { ok: true, state: JSON.stringify(mode) };
}

export function readTranslatorMode(stored?: string | null): TranslatorMode {
  if (!stored) return { ...translatorModeDefaults };
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return { ...translatorModeDefaults };
  }
  if (typeof parsed !== 'object' || parsed === null) return { ...translatorModeDefaults };
  const record = parsed as Record<string, unknown>;
  const ownerLanguage =
    typeof record.ownerLanguage === 'string' && isTag(record.ownerLanguage)
      ? record.ownerLanguage.trim()
      : translatorModeDefaults.ownerLanguage;
  const clientLanguage =
    typeof record.clientLanguage === 'string' && isTag(record.clientLanguage)
      ? record.clientLanguage.trim()
      : translatorModeDefaults.clientLanguage;
  const wanted = record.enabled === true;
  const usable =
    isTag(ownerLanguage) && isTag(clientLanguage) && base(ownerLanguage) !== base(clientLanguage);
  return { enabled: wanted && usable, ownerLanguage, clientLanguage };
}

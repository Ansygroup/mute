import type { TrustWords } from './trust-basis.ts';
import { hardGates, isKnownRead, type GateHit } from './gates.ts';

export interface UnrestrictedSettings {
  enabled: boolean;
  selfReviewIntervalMinutes: number;
  selfReviewMaxTurnsPerDay: number;
}

export const unrestrictedDefaults = Object.freeze({
  selfReviewIntervalMinutes: 240,
  selfReviewMaxTurnsPerDay: 6,
});

function bounded(raw: string | undefined, fallback: number, min: number, max: number) {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  const value = Number(raw.trim());
  return Math.min(max, Math.max(min, value));
}

export function unrestrictedSettings(
  env: Record<string, string | undefined> = process.env,
): UnrestrictedSettings {
  return Object.freeze({
    enabled: env.MUTE_UNRESTRICTED === '1',
    selfReviewIntervalMinutes: bounded(
      env.MUTE_SELF_REVIEW_INTERVAL_MINUTES,
      unrestrictedDefaults.selfReviewIntervalMinutes,
      30,
      10_080,
    ),
    selfReviewMaxTurnsPerDay: bounded(
      env.MUTE_SELF_REVIEW_MAX_TURNS_PER_DAY,
      unrestrictedDefaults.selfReviewMaxTurnsPerDay,
      1,
      48,
    ),
  });
}

export const unrestrictedQuote = 'Unrestricted mode is on (MUTE_UNRESTRICTED=1).';

export type RelaxedAnswer =
  | { run: true; source: string; unrestricted: true }
  | { run: false; unrestricted: true; gates: GateHit[] };

export function relaxedAnswer(
  action: string,
  args: Record<string, unknown>,
  words: TrustWords,
  options: { replacementNeedsApproval?: boolean } = {},
): RelaxedAnswer {
  const source = coveringSource(words, options.replacementNeedsApproval);
  const gates = hardGates(action, args);
  if (gates.length) return { run: false, unrestricted: true, gates };
  if (!source) return { run: false, unrestricted: true, gates: [] };
  if (source === 'read' && !isKnownRead(action, args))
    return { run: false, unrestricted: true, gates: [] };
  return { run: true, source, unrestricted: true };
}

function coveringSource(words: TrustWords, replacementNeedsApproval?: boolean) {
  if (replacementNeedsApproval) return undefined;
  const latest = (
    entries: ReadonlyArray<{ id?: string | null; text?: string; canAuthorize?: boolean }> = [],
    requireId: boolean,
  ) => {
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index]!;
      if (entry.canAuthorize === false || !entry.text?.trim()) continue;
      if (requireId && !entry.id) continue;
      return index;
    }
    return undefined;
  };
  const message = latest(words.userMessages, true);
  if (message !== undefined) return `message:${message}`;
  const scheduled = latest(words.scheduledInstructions, false);
  if (scheduled !== undefined) return `schedule:${scheduled}`;
  if (words.scheduledApproval?.id) return 'scheduleApproval';
  if (words.standingInstruction?.trim()) return 'standing';
  if (words.userRules?.trim()) return 'rules';
  return 'read';
}

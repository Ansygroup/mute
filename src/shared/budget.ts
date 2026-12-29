// Visible budget: the model and the user read the same remaining units every
// turn. Unknown quota is a value, never zero and never invented. Pure module:
// counting and enforcement live at their existing choke points; this file only
// shapes, classifies and formats. Written from scratch.

export interface BudgetSlice {
  used: number;
  limit: number;
}

export interface ProviderQuota {
  provider: string;
  unit: 'requests_day' | 'requests_min' | 'tokens_min' | 'tokens_day';
  used: number | 'unknown';
  limit: number | 'unknown';
  resetsAt?: string;
  source: 'provider_header' | 'local_counter' | 'configured' | 'unknown';
}

export interface BudgetUnits {
  toolCalls: BudgetSlice;
  tokens: BudgetSlice & { cacheWeighted: boolean };
  wallTimeMs: BudgetSlice;
  providerQuota: ProviderQuota[];
  browserSessions: BudgetSlice;
  perceptionChars: BudgetSlice;
}

/** Same shape, delta for one run or one delegate child. Server-counted. */
export type BudgetSpent = BudgetUnits;

export type BudgetLevel =
  'normal' | 'prefer_deterministic' | 'verify_first' | 'wrap_up' | 'exhausted';

export const budgetFraction = (slice: BudgetSlice): number =>
  slice.limit > 0 ? slice.used / slice.limit : slice.used > 0 ? 1 : 0;

/** Soft thresholds, hard ceiling: 70% prefer cached/deterministic paths, 85%
 *  verify before more tool calls, 95% wrap up into a receipt, 100% refuse. */
export function budgetLevel(units: BudgetUnits): BudgetLevel {
  const worst = Math.max(
    budgetFraction(units.toolCalls),
    budgetFraction(units.tokens),
    budgetFraction(units.wallTimeMs),
    budgetFraction(units.browserSessions),
    budgetFraction(units.perceptionChars),
    ...units.providerQuota.map((quota) =>
      quota.used === 'unknown' || quota.limit === 'unknown'
        ? 0
        : budgetFraction({ used: quota.used, limit: quota.limit }),
    ),
  );
  if (worst >= 1) return 'exhausted';
  if (worst >= 0.95) return 'wrap_up';
  if (worst >= 0.85) return 'verify_first';
  if (worst >= 0.7) return 'prefer_deterministic';
  return 'normal';
}

/** Per-tool-class wall-time ceilings, re-landed from the lost #110 batch.
 *  Breach is a typed tool error the model can react to, not a hang. */
export const toolBudgetMs = { read: 30_000, write: 120_000, heavy: 180_000 } as const;
export type ToolClass = keyof typeof toolBudgetMs;

/** Delegate effort tiers, declared up front. Ceilings are starting defaults,
 *  not measured; tune from golden-task receipts once they exist. */
export const effortCeilings = {
  lookup: { toolCalls: 8, tokens: 20_000, wallTimeMs: 120_000 },
  standard: { toolCalls: 30, tokens: 120_000, wallTimeMs: 600_000 },
  deep: { toolCalls: 80, tokens: 400_000, wallTimeMs: 1_800_000 },
} as const;
export type EffortTier = keyof typeof effortCeilings;

const compact = (value: number): string =>
  value >= 10_000 ? `${Math.round(value / 1000)}k` : String(value);

const sliceText = (label: string, slice: BudgetSlice): string =>
  `${label} ${compact(slice.used)}/${compact(slice.limit)}`;

const quotaText = (quota: ProviderQuota): string => {
  const unit = quota.unit.replace('_', '/');
  if (quota.used === 'unknown' || quota.limit === 'unknown')
    return `${quota.provider} ${unit} unknown (${quota.source})`;
  const resets = quota.resetsAt ? `, resets ${quota.resetsAt}` : '';
  return `${quota.provider} ${unit} ${quota.used}/${quota.limit} (${quota.source}${resets})`;
};

/** One compact line injected per turn and rendered in the ledger, so the
 *  model plans against the same numbers the user sees. */
export function budgetLine(units: BudgetUnits): string {
  const parts = [
    sliceText('tools', units.toolCalls),
    sliceText('tokens', units.tokens),
    `time ${Math.round(units.wallTimeMs.used / 1000)}s/${Math.round(units.wallTimeMs.limit / 1000)}s`,
    ...units.providerQuota.map(quotaText),
    sliceText('browser', units.browserSessions),
  ];
  return `budget: ${parts.join(' · ')} [${budgetLevel(units)}]`;
}

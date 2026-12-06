import type { TurnUsage } from '../../shared/turn-usage';
import { formatNumber } from './date-format';
import { money } from './money';

export interface TurnBudget {
  budget: number;
  before: number;
  after: number;
  kept: string[];
  dropped: string[];
  fits: boolean;
}

export interface TurnUsageModelLine {
  key: string;
  name: string;
  tokens: string;
  cost: string;
  failed?: string;
}

export interface TurnUsageViewModel {
  summary: string;
  models: TurnUsageModelLine[];
  backups: string[];
  budget?: string;
}

const tokens = (value: number) => `${formatNumber(value)} ${value === 1 ? 'token' : 'tokens'}`;

const requests = (value: number) =>
  `${formatNumber(value)} ${value === 1 ? 'request' : 'requests'}`;

function costParts(billed: number, estimate: number, unpriced: number, showCosts = true) {
  if (!showCosts) return estimate > 0 ? ['Plan usage, not charged'] : [];
  const parts: string[] = [];
  if (billed > 0) parts.push(`${money(billed)} API cost`);
  if (estimate > 0) parts.push(`${money(estimate)} plan estimate, not charged`);
  if (unpriced > 0) parts.push(`${requests(unpriced)} with no price`);
  return parts.length ? parts : ['No recorded cost'];
}

export function turnUsageView(
  usage: TurnUsage,
  budget?: TurnBudget,
  showCosts = true,
): TurnUsageViewModel {
  const failed = usage.models.reduce((total, row) => total + row.failed, 0);
  const summary = [
    tokens(usage.totalTokens),
    ...(usage.models.length
      ? costParts(usage.billedUsd, usage.estimateUsd, usage.unpriced, showCosts)
      : []),
    ...(failed ? [`${formatNumber(failed)} failed`] : []),
  ].join(' · ');
  const models = usage.models.map((row) => ({
    key: `${row.provider}/${row.model}`,
    name: row.model,
    tokens: tokens(row.totalTokens),
    cost: costParts(row.billedUsd, row.estimateUsd, row.unpriced, showCosts).join(' · '),
    ...(row.failed ? { failed: `${formatNumber(row.failed)} failed` } : {}),
  }));
  const backups = usage.fallbacks.map((hop) => `${hop.from} failed, so this used ${hop.to}`);
  let note: string | undefined;
  if (budget && !budget.fits)
    note = `Instructions and required tools need about ${tokens(budget.after)} of ${tokens(budget.budget)}`;
  else if (budget?.dropped.length)
    note = `Unloaded ${formatNumber(budget.dropped.length)} optional ${
      budget.dropped.length === 1 ? 'tool' : 'tools'
    } to fit ${tokens(budget.budget)}: ${budget.dropped.join(', ')}`;
  return { summary, models, backups, ...(note ? { budget: note } : {}) };
}

export type BudgetAlert = 'half' | 'eighty' | 'spent';

/** The share of a task budget at which each alert fires. */
export const ALERT_AT = { half: 0.5, eighty: 0.8, spent: 1 } as const;

const ORDER: readonly BudgetAlert[] = ['half', 'eighty', 'spent'];

/**
 * Queue item K4: a budget per task, with alerts at half and at eighty percent. A budget that cannot
 * be read (no positive limit, or a spend that is not a number) counts as spent, so a caller stops
 * instead of spending with no ceiling.
 */
export function budgetAlerts(spent: number, limit: number): BudgetAlert[] {
  if (!(limit > 0) || !Number.isFinite(limit) || !Number.isFinite(spent) || spent < 0)
    return ['spent'];
  const share = spent / limit;
  return ORDER.filter((alert) => share >= ALERT_AT[alert]);
}

/** The highest alert that has not been announced yet, so a task hears each one once. */
export function nextBudgetAlert(
  spent: number,
  limit: number,
  announced: readonly BudgetAlert[],
): BudgetAlert | undefined {
  return budgetAlerts(spent, limit)
    .filter((alert) => !announced.includes(alert))
    .at(-1);
}

/** Recording an alert also records every lower one: a task that jumps from 40% to 85% is past half. */
export function announce(announced: readonly BudgetAlert[], alert: BudgetAlert): BudgetAlert[] {
  const reached = ORDER.slice(0, ORDER.indexOf(alert) + 1);
  return ORDER.filter((entry) => reached.includes(entry) || announced.includes(entry));
}

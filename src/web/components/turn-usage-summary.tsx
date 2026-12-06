import type { TurnUsage } from '../../shared/turn-usage';
import { turnUsageView, type TurnBudget } from '../lib/turn-usage-view';

export function TurnUsageSummary({
  usage,
  budget,
  showCosts = true,
}: {
  usage: TurnUsage;
  budget?: TurnBudget;
  showCosts?: boolean;
}) {
  if (
    usage.totalTokens === 0 &&
    usage.billedUsd === 0 &&
    usage.estimateUsd === 0 &&
    usage.unpriced === 0
  ) {
    return null;
  }
  const view = turnUsageView(usage, budget, showCosts);
  return (
    <section className="usage-turn" aria-label="Usage for this request" data-analytics-private>
      <p className="usage-turn-summary">{view.summary}</p>
      {view.models.length > 1 && (
        <ul className="usage-turn-models">
          {view.models.map((model) => (
            <li key={model.key}>
              <b>{model.name}</b>
              <span> · {[model.tokens, model.cost, model.failed].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      )}
      {view.backups.map((line) => (
        <p key={line} className="usage-plan-note">
          {line}
        </p>
      ))}
      {view.budget && <p className="usage-plan-note">{view.budget}</p>}
    </section>
  );
}

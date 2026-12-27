import { useEffect, useRef, useState } from 'react';
import { appPages } from '../../shared/app-links';
import type { FailureCard } from '../../shared/failure-card';
import type { ModelFailureSummary } from '../../shared/model-quota';
import { copyContent } from '../lib/clipboard';
import { CircleAlert } from './icons';

export function ModelFailureCard({ failure }: { failure: ModelFailureSummary }) {
  return (
    <section className="model-failure-card" aria-label={failure.title}>
      <header className="model-failure-header">
        <CircleAlert size={16} className="model-failure-icon" aria-hidden="true" />
        <span className="model-failure-title">{failure.title}</span>
        {(failure.model || failure.status) && (
          <span className="model-failure-badges">
            {failure.model && <code className="model-failure-badge">{failure.model}</code>}
            {failure.status && <code className="model-failure-badge">{failure.status}</code>}
          </span>
        )}
      </header>
      <p className="model-failure-guidance">{failure.guidance}</p>
      <details className="model-failure-details" data-analytics-private>
        <summary>Provider details</summary>
        <pre>{failure.details}</pre>
      </details>
      <div className="model-failure-actions">
        <a className="model-failure-link" href="/settings/models">
          Change the model or check its connection in {appPages['/settings/models']}
        </a>
      </div>
    </section>
  );
}

export function ModelFailureInline({
  failure,
  prefix,
  code,
  showDetails = true,
}: {
  failure: ModelFailureSummary;
  prefix?: string;
  code?: string;
  showDetails?: boolean;
}) {
  return (
    <div className="model-failure-inline">
      <p className="model-failure-inline-lead">
        {prefix}
        <strong>{failure.title}.</strong> {failure.guidance}
        {failure.status && <code className="model-failure-badge">{failure.status}</code>}
        {code && <code className="model-failure-badge">{code}</code>}
      </p>
      {showDetails && (
        <details className="model-failure-details" data-analytics-private>
          <summary>Provider details</summary>
          <pre>{failure.details}</pre>
        </details>
      )}
    </div>
  );
}

/**
 * The card for a turn that failed. The lead is chosen by cause and says what happened in the
 * person's terms, there is one link and only where a setting is the remedy, and the recorded
 * failure sits behind a disclosure that copies whole: a report needs that string, and it is not
 * what anyone should read first. Nothing here renames the cause the failure did not name.
 */
export function TurnFailureCard({ card }: { card: FailureCard }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await copyContent(card.details);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopyState('idle'), 2_000);
  }
  return (
    <section className="model-failure-card turn-failure" aria-label={card.lead}>
      <header className="model-failure-header">
        <CircleAlert size={16} className="model-failure-icon" aria-hidden="true" />
        <span className="model-failure-title">{card.lead}</span>
      </header>
      {card.action && (
        <div className="model-failure-actions">
          {/* The only route a failure action has today; add the page here when a second appears. */}
          <a className="model-failure-link" href="/settings/models">
            {card.action.label}
          </a>
        </div>
      )}
      <details className="model-failure-details" data-analytics-private>
        <summary>What the model reported</summary>
        <pre>{card.details}</pre>
        <button type="button" className="model-failure-copy" onClick={copy}>
          {copyState === 'copied'
            ? 'Copied'
            : copyState === 'failed'
              ? 'Copy failed'
              : 'Copy details'}
        </button>
      </details>
    </section>
  );
}

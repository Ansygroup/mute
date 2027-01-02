import { appPages } from '../../shared/app-links';
import { freeEndpointAction, freeEndpointNote } from '../../shared/onboarding-model';
import type { ModelFailureSummary } from '../../shared/model-quota';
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

/**
 * What a reply says on a machine that cannot answer at all.
 *
 * Not a failure: nothing was tried, so nothing failed. The words are the setup card's own - the
 * same title, the same note that names the free key and where to paste it, the same "Add a key"
 * link to Models, which is where both ways in live: a key, or Mute's own model on this computer.
 * A first run that never had a model must not be told that something broke, because the next thing
 * a person does with that sentence is go looking for the fault.
 */
export function ModelSetupPointer({ title, note }: { title: string; note?: string }) {
  return (
    <section className="model-setup-pointer" aria-label={title}>
      <p className="model-failure-title">{title}</p>
      <p className="model-failure-guidance">{note ?? freeEndpointNote}</p>
      <div className="model-failure-actions">
        <a className="model-failure-link" href="/settings/models" data-testid="model-setup-pointer">
          {freeEndpointAction}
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

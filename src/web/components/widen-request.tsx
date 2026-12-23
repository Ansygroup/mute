import { useState } from 'react';
import {
  widenApprovalLimits,
  widenAskHeading,
  widenConsequence,
  widenDeclinedUntil,
  widenGrantEndsAt,
  widenSectionLabels,
  widenStatusAt,
  type WidenRequestRecord,
  type WidenSection,
} from '../../shared/widen-requests';
import { api, errorMessage } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';
import { Button, Notice } from './ui';

interface WidenResponse {
  requests: WidenRequestRecord[];
}

const at = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export interface WidenRequestCardProps {
  request: WidenRequestRecord;
  busy?: boolean;
  error?: string;
  onAnswer?(decision: 'approved' | 'declined'): void;
  onClose?(): void;
}

/**
 * The card itself: one request in, one decision out, no fetching.
 *
 * It is separate from `WidenRequest` so that every state can be rendered from plain props. The
 * fetching wrapper is the part that had a bug once: it read `requests` off the hook, which returns
 * the page snapshot, so the answer is on `data` and the card rendered nothing at all. A test that
 * renders this component would have caught that; a test that checks the wiring cannot.
 */
export function WidenRequestCard({
  request,
  busy = false,
  error = '',
  onAnswer,
  onClose,
}: WidenRequestCardProps) {
  const { section } = request;
  const label = widenSectionLabels[section];
  const lower = label.toLowerCase();
  const status = widenStatusAt(request);

  if (status === 'pending')
    return (
      <section className="widen-request-card" aria-label={`${label} request from Mute`}>
        <h3 className="widen-request-heading">{widenAskHeading(section)}</h3>
        <p className="field-hint">Mute said: “{request.reason}”</p>
        <p className="widen-request-consequence">{widenConsequence(section)}</p>
        <p className="field-hint">{widenApprovalLimits(section)}</p>
        <div className="widen-request-actions">
          <Button size="sm" disabled={busy} onClick={() => onAnswer?.('approved')}>
            Approve {lower} for 30 minutes
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onAnswer?.('declined')}
          >
            Decline, keep {lower} closed
          </Button>
        </div>
        {error && <Notice>{error}</Notice>}
      </section>
    );

  if (status === 'approved') {
    const ends = widenGrantEndsAt(request);
    if (ends)
      return (
        <section className="widen-request-card" aria-label={`${label} is open to Mute`}>
          <h3 className="widen-request-heading">{label} is open to Mute</h3>
          <p>
            You approved this at {at(request.decidedAt!)}, so Mute can change {label} until{' '}
            {at(ends)}.
          </p>
          <p className="field-hint">It closes by itself at {at(ends)} even if you do nothing.</p>
          <div className="widen-request-actions">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onClose?.()}>
              Close it now
            </Button>
          </div>
          {error && <Notice>{error}</Notice>}
        </section>
      );
    return (
      <section className="account-region" aria-label={`${label} approval ended`}>
        <p className="field-hint">
          You approved this at {at(request.decidedAt!)} and it has ended, so {label} is closed to
          Mute again.
        </p>
      </section>
    );
  }

  if (status === 'declined') {
    const until = widenDeclinedUntil(request);
    return (
      <section className="account-region" aria-label={`${label} request declined`}>
        <p className="field-hint">
          You declined this at {at(request.decidedAt!)}, so {label} stays closed.
          {until ? ` Mute cannot ask again before ${at(until)}.` : ''}
        </p>
      </section>
    );
  }

  return (
    <section className="account-region" aria-label={`${label} request lapsed`}>
      <p className="field-hint">
        Mute asked to change {label} and nobody answered, so the ask lapsed and nothing was widened.
      </p>
    </section>
  );
}

/**
 * The owner's side of one widening request, shown inside the surface it would open.
 *
 * It lives here, in the section itself, for a reason: the driver is refused inside Rules, Computer
 * use and Privacy & data, so a card in one of those panels is a card Mute cannot reach. Anywhere
 * else in Settings the driver may act, and an approval button there would be a button Mute could
 * press for itself.
 */
export function WidenRequest({ section }: { section: WidenSection }) {
  const { data, refresh } = usePageData<WidenResponse>('/api/widen-requests');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = data?.requests.find((entry) => entry.section === section);
  if (!request) return null;

  async function answer(decision: 'approved' | 'declined') {
    setBusy(true);
    setError('');
    try {
      await api(`/api/widen-requests/${request!.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    setBusy(true);
    setError('');
    try {
      await api(`/api/widen-requests/${request!.id}/close`, { method: 'POST' });
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WidenRequestCard
      request={request}
      busy={busy}
      error={error}
      onAnswer={(decision) => void answer(decision)}
      onClose={() => void close()}
    />
  );
}

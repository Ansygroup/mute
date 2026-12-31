import { useState } from 'react';
import {
  widenApprovalLimits,
  widenAskMinutes,
  widenDeclinedUntil,
  widenGrantEndsAt,
  widenAskHeading,
  widenConsequence,
  widenSectionLabels,
  widenStatusAt,
  type WidenRequestRecord,
} from '../../shared/widen-requests';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage } from '../lib/api';
import { Button } from './ui';

/**
 * The consent panel, S2: the ask arrives over the conversation it belongs to, not buried in
 * Settings. Two things it says that the old card could not.
 *
 * It says what happens when Mute cannot tell what the request is. Rules answer the asks the app
 * recognises; this row answers the one no rule speaks about, and it is the person's choice, shown
 * before the ask and changeable after it. It also shows the two outcomes side by side - what opens
 * if they allow, what stays shut if they decline - because a confidence figure is a number nobody
 * can act on.
 */

export type UnknownDefault = 'ask' | 'proceed' | 'stop';

const KEY = 'mute.unknown-default';

const unknownCopy: Record<UnknownDefault, string> = {
  ask: 'Mute stops and asks you first.',
  proceed: 'Mute goes ahead and tells you after.',
  stop: 'Mute stops and does nothing.',
};

const order: UnknownDefault[] = ['ask', 'proceed', 'stop'];

function readDefault(): UnknownDefault {
  try {
    const stored = window.localStorage.getItem(KEY);
    if (stored === 'ask' || stored === 'proceed' || stored === 'stop') return stored;
  } catch {}
  return 'ask';
}

interface WidenResponse {
  requests: WidenRequestRecord[];
}

export function ConsentSheet() {
  const { data, refresh } = usePageData<WidenResponse>('/api/widen-requests');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unknown, setUnknown] = useState<UnknownDefault>(readDefault);

  // A read that has not landed yet, or one that came back without the list, draws nothing. The
  // sheet asks the owner a question about a specific request; without one there is no question.
  const request = data?.requests?.[0];
  if (!request) return null;
  const status = widenStatusAt(request);

  const label = widenSectionLabels[request.section];
  const at = (iso: string) =>
    new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const declinedUntil = widenDeclinedUntil(request);
  const grantedUntil = status === 'approved' ? widenGrantEndsAt(request) : null;

  const choose = (value: UnknownDefault) => {
    setUnknown(value);
    try {
      window.localStorage.setItem(KEY, value);
    } catch {}
  };

  const answer = async (decision: 'approved' | 'declined') => {
    setBusy(true);
    setError('');
    try {
      await api(`/api/widen-requests/${request.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const title =
    status === 'pending'
      ? widenAskHeading(request.section)
      : status === 'approved'
        ? `${label} is open to Mute`
        : status === 'declined'
          ? `${label} stays closed`
          : `The ask to change ${label} lapsed`;

  const close = async () => {
    setBusy(true);
    setError('');
    try {
      await api(`/api/widen-requests/${request.id}/close`, { method: 'POST' });
      refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="consent-layer">
      <div className="consent-scrim" aria-hidden="true" />
      <section
        className="consent-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`${label} request from Mute`}
      >
        <span className="consent-handle" aria-hidden="true" />
        <h2 className="consent-title">{title}</h2>

        {status === 'pending' && (
          <>
            <p className="consent-reason">Mute said: “{request.reason}”</p>
            <p className="consent-consequence">{widenConsequence(request.section)}</p>
            <div className="consent-outcomes">
              <div className="consent-outcome">
                <span className="consent-outcome-when">If you allow</span>
                <p>{widenApprovalLimits(request.section)}</p>
              </div>
              <div className="consent-outcome">
                <span className="consent-outcome-when">If you decline</span>
                <p>
                  Nothing opens. {label} stays closed, and Mute cannot ask again for{' '}
                  {Math.round(widenAskMinutes / 60)} hours. It keeps working on what it can already
                  do without it.
                </p>
              </div>
            </div>
          </>
        )}

        {status === 'approved' && (
          <div className="consent-outcomes">
            <div className="consent-outcome">
              <span className="consent-outcome-when">What is open</span>
              <p>
                From {at(request.decidedAt ?? request.askedAt)}
                {grantedUntil ? ` until ${at(grantedUntil)}` : ''}, and only this one. The other two
                surfaces stay closed.
              </p>
            </div>
            <div className="consent-outcome">
              <span className="consent-outcome-when">When it ends</span>
              <p>It closes by itself, even if you do nothing. You can close it now, below.</p>
            </div>
          </div>
        )}

        {status === 'declined' && (
          <div className="consent-outcomes">
            <div className="consent-outcome">
              <span className="consent-outcome-when">What happened</span>
              <p>
                You declined at {at(request.decidedAt ?? request.askedAt)}, so nothing was widened
                and the other two surfaces were never touched.
              </p>
            </div>
            <div className="consent-outcome">
              <span className="consent-outcome-when">When it can ask again</span>
              <p>
                {declinedUntil
                  ? `Not before ${at(declinedUntil)}.`
                  : `Not for ${Math.round(widenAskMinutes / 60)} hours.`}{' '}
                Mute keeps working on what it can already do without it.
              </p>
            </div>
          </div>
        )}

        {status === 'expired' && (
          <p className="consent-consequence">
            Nobody answered, so the ask lapsed and nothing was widened. An unanswered ask never turns
            into an approval by waiting.
          </p>
        )}

        <div className="consent-unknown">
          <div className="consent-unknown-head">
            <span className="consent-unknown-title">When Mute cannot tell what a request is</span>
            <span className="consent-unknown-value">{unknownCopy[unknown]}</span>
          </div>
          <div
            className="consent-modes"
            role="radiogroup"
            aria-label="Default for a request no rule covers"
          >
            {order.map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={unknown === value}
                className={`consent-mode${unknown === value ? ' is-on' : ''}`}
                onClick={() => choose(value)}
              >
                {value === 'ask' ? 'Ask me' : value === 'proceed' ? 'Go ahead' : 'Stop'}
              </button>
            ))}
          </div>
          <p className="consent-unknown-note">
            This covers everything the rules above do not. It applies before the ask arrives, and
            you can change it here at any time.
          </p>
        </div>

        {status === 'pending' && (
          <div className="consent-actions">
            <Button disabled={busy} onClick={() => void answer('approved')}>
              Allow {label.toLowerCase()}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void answer('declined')}>
              Decline
            </Button>
          </div>
        )}
        {status === 'approved' && (
          <div className="consent-actions">
            <Button variant="outline" disabled={busy} onClick={() => void close()}>
              Close it now
            </Button>
          </div>
        )}
        {error && <p className="consent-error">{error}</p>}
      </section>
    </div>
  );
}

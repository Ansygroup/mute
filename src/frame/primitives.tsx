/* The seven primitives. Every page is built from these and from nothing else.
   A primitive owns its shape, its spacing and its states; a page passes data and
   callbacks. If a page needs a new shape, the shape is added here and named in
   the frame's README, not drawn privately in the page. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { approvedBy, askCopy, releaseHold } from './ask-consent';
import { hearError, type Hear } from './hear';
import './primitives.css';

/* 1. Say: a message, yours or Mute's. Yours is a quiet bubble; Mute's words are
   plain on the page with the two-bar mark, because a machine's words are not a
   chat bubble, they are the answer. */
export function Say({
  from,
  children,
  at,
}: {
  from: 'you' | 'mute';
  children: ReactNode;
  at?: string;
}) {
  if (from === 'you') {
    return (
      <div className="say" data-from="you">
        <div className="say-bubble">
          {at && (
            <div className="say-wave">
              <span className="play">▶</span>
              <span className="bars" aria-hidden>
                {[5, 9, 14, 8, 12, 6, 11, 15, 7, 10].map((height, index) => (
                  <i key={index} style={{ height }} />
                ))}
              </span>
              <span className="time">{at}</span>
            </div>
          )}
          {children}
        </div>
      </div>
    );
  }
  return (
    <div className="say" data-from="mute">
      <span className="say-mark" aria-hidden>
        <b />
        <b />
      </span>
      <span className="say-text">{children}</span>
    </div>
  );
}

/* 1b. Steps: the work, as plain lines that appear as they start. Never a plan
   listed in advance, and never a progress bar. */
export function Steps({
  title,
  count,
  steps,
}: {
  title: string;
  count?: string;
  steps: Array<{ text: string; state: 'done' | 'now' | 'next'; at?: string }>;
}) {
  return (
    <ul className="steps">
      <li className="head">
        <b>{title}</b>
        {count && <span className="count">{count}</span>}
      </li>
      {steps.map((step, index) => (
        <li className="step" key={`${index}:${step.text}`} data-now={step.state === 'now'}>
          {step.state === 'now' ? (
            <span className="ring" />
          ) : (
            <span className="tick">{step.state === 'done' ? '✓' : ''}</span>
          )}
          <span>{step.text}</span>
          <span className="t">{step.at ?? ''}</span>
        </li>
      ))}
    </ul>
  );
}

/* 2. Line: one row in any list. The only shape a list has, in every page. */
export function Lines({ children }: { children: ReactNode }) {
  return <ul className="lines">{children}</ul>;
}

export function Line({
  label,
  detail,
  state,
  onSelect,
}: {
  label: string;
  detail?: string;
  state?: { word: string; kind?: 'now' | 'done' };
  onSelect?: () => void;
}) {
  return (
    <li
      className="line-row"
      data-state={state?.kind}
      onClick={onSelect}
      role={onSelect ? 'link' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onKeyDown={(event) => onSelect && event.key === 'Enter' && onSelect()}
    >
      <span className="label">
        {label}
        {detail && <span className="detail">{detail}</span>}
      </span>
      {state && <span className="state">{state.word}</span>}
    </li>
  );
}

/* 3. Live: one machine. A screen, a pointer, and one line above it saying whose
   it is and what it is doing. Never a card with controls under it: the one control
   it may carry sits in that line, not under the screen. */
export function Live({
  title,
  note,
  address,
  action,
  pointer = true,
  said,
  children,
}: {
  title: string;
  note: string;
  address?: string;
  /** The one control, in the status line. A real screen brings its own pointer. */
  action?: ReactNode;
  /** The frame's own pointer, for a shape drawn before there was a screen to draw. */
  pointer?: boolean;
  /** One line under the screen, for the promise the panel makes. */
  said?: string;
  children?: ReactNode;
}) {
  return (
    <div className="live-pane">
      <div className="live-status">
        <b>{title}</b>
        <span className="owner">
          <i />
          {note}
        </span>
        {action && <span className="live-action">{action}</span>}
      </div>
      <div className="screen">
        <div className="win">
          {address && (
            <div className="win-bar">
              <span className="dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              <span className="addr">{address}</span>
            </div>
          )}
          <div className="win-body">{children}</div>
        </div>
        {pointer && (
          <span className="cursor" style={{ left: '58%', top: '64%' }}>
            <svg width="16" height="20" viewBox="0 0 16 20" aria-hidden>
              <path
                d="M1 1l12 9-5.5.8L11 18l-2.6 1-3.3-7L1 15z"
                fill="currentColor"
                stroke="#fff"
                strokeWidth="1"
              />
            </svg>
            <span className="tag">Mute</span>
          </span>
        )}
      </div>
      {said && <p className="live-said">{said}</p>}
    </div>
  );
}

/* 4. Ask: the gate. The question, what it touches, and the circle held to say
   yes. Letting go or saying nothing is no, and no is never a loss.
   Once it is answered the card stays, because what was asked is the record of the
   turn: one line says where it got to, and the hold is gone. */
export type AskState = 'pending' | 'working' | 'done' | 'declined' | 'expired' | 'uncertain';

const settled: Record<Exclude<AskState, 'pending'>, string> = {
  working: 'Working on it.',
  done: 'Done.',
  declined: 'Cancelled.',
  expired: 'Expired.',
  uncertain: 'May have run.',
};

export function Ask({
  label,
  question,
  touches,
  state = 'pending',
  failure,
  hear,
  onAnswer,
}: {
  label: string;
  question: string;
  touches: string[];
  state?: AskState;
  failure?: string;
  /** The frame's microphone, when this page has one. Without it the hold is the whole gesture. */
  hear?: Hear;
  onAnswer: (approved: boolean) => void;
}) {
  const [progress, setProgress] = useState(0);
  const timer = useRef<number | null>(null);
  const heard = useRef<string[]>([]);
  // Unknown counts as hearing, so a hold that says nothing sends nothing until the build has said
  // it cannot hear. The other default would approve on a press before the status was known.
  const [listening, setListening] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const copy = askCopy(listening !== false);

  useEffect(() => {
    if (!hear) return setListening(false);
    let live = true;
    void hear
      .status()
      // A read that did not arrive is unknown, not a build that cannot hear: the card keeps
      // the press as the whole gesture and says nothing about a microphone it never asked.
      .then(
        (answer) => live && setListening(answer === 'yes' ? true : answer === 'no' ? false : null),
      )
      .catch(() => live && setListening(null));
    return () => {
      live = false;
    };
  }, [hear]);

  const start = () => {
    setNote(null);
    heard.current = [];
    const began = Date.now();
    timer.current = window.setInterval(() => {
      const share = Math.min(1, (Date.now() - began) / 900);
      setProgress(share);
      if (share >= 1 && timer.current) {
        window.clearInterval(timer.current);
        timer.current = null;
      }
    }, 40);
    void hear?.start((line) => heard.current.push(line)).catch(() => undefined);
  };
  const cancel = () => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    heard.current = [];
    setProgress(0);
    void hear?.stop().catch(() => undefined);
  };
  /*
   * The decision is what the microphone heard, not how long the finger was down. The hold used to
   * approve on a timer while the card said "say yes", which took consent from an owner who had been
   * told his silence withheld it.
   */
  const finish = () => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    const settle = async () => {
      // The decision is made inside releaseHold, after stop() has landed the last window. Reading
      // the lines here first loses the spoken yes of every hold shorter than one window.
      const { consent, failure } = await releaseHold({
        hear,
        listening: listening !== false,
        heard: heard.current,
      });
      heard.current = [];
      setProgress(0);
      if (approvedBy(consent)) return onAnswer(true);
      setNote(failure ? hearError(failure) : 'Nothing was sent.');
    };
    void settle();
  };
  useEffect(() => cancel, []);

  return (
    <section className="ask">
      <span className="label">{label}</span>
      <h1>{question}</h1>
      <ul className="touches">
        {touches.map((touch, index) => (
          <li key={`${index}:${touch}`}>
            <em>{index + 1}</em>
            {touch}
          </li>
        ))}
      </ul>
      {state !== 'pending' ? (
        <>
          <p className="ask-outcome" data-state={state} role="status">
            {settled[state]}
          </p>
          {failure && (
            <p className="ask-note" data-kind="failure">
              {failure}
            </p>
          )}
        </>
      ) : (
        <div className="hold-wrap">
          <div
            className="hold-stack"
            onPointerDown={start}
            onPointerUp={finish}
            onPointerCancel={cancel}
            role="button"
            aria-label={copy.hold}
          >
            <span className="hold" style={{ ['--hold' as string]: `${progress * 128}deg` }} />
            <span className="hold-core">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.9}
                aria-hidden
              >
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </span>
          </div>
          <span className="hold-label">
            <b>{copy.hold}</b>
          </span>
          <span className="hold-safe">{note ?? copy.safe}</span>
        </div>
      )}
    </section>
  );
}

/* 5. Empty: a page with nothing in it yet. One sentence about what this page is
   for, and what can be said here. No illustration, no arrows, no tour. */
export function Empty({ title, lead, says }: { title: string; lead: string; says?: string[] }) {
  return (
    <section className="empty">
      <h1>{title}</h1>
      <p className="lead">{lead}</p>
      {says && (
        <ul className="says">
          {says.map((say) => (
            <li key={say}>
              <q>{say}</q>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* 6. Quiet: loading, reconnecting, failed. One line where the thing would be.
   No spinner, no dialog, no toast. */
export function Quiet({
  kind = 'loading',
  children,
}: {
  kind?: 'loading' | 'error';
  children: ReactNode;
}) {
  return (
    <div className="quiet" data-kind={kind}>
      {kind === 'loading' && (
        <span className="dots3" aria-hidden>
          <i />
          <i />
          <i />
        </span>
      )}
      <span>{children}</span>
    </div>
  );
}

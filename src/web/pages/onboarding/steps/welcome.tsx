import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowRight } from '../../../components/icons';
import { Button } from '../../../components/ui';
import {
  desktopRuntimeAvailable,
  desktopStatus,
  subscribeDesktopStatus,
} from '../../../lib/desktop';
import type { StepProps } from '..';

/*
 * What Mute is, and what it is for, on the one screen that has to say it.
 *
 * The four cards are the only place a first run says what the product does: a person who has never
 * seen Mute cannot otherwise know this product has schedules or a vault. That is information, not a
 * tour. The name pill and the state line that used to sit here are not coming back: the pill repeats
 * the window chrome, which already says Mute, and the state line narrated what the mascot's face is
 * drawing a few hundred pixels away.
 */

/**
 * The four things Mute is for, in the order the app itself uses them. They are the same four on
 * every screen of first run: the welcome names them once, and the rest of the sequence is each of
 * them in turn.
 */
const surfaces = [
  { name: 'Chat', line: 'Hand over work' },
  { name: 'Tasks', line: 'Own workspace' },
  { name: 'Schedules', line: 'Runs while away' },
  { name: 'Vault', line: 'Keys and logins' },
];

/**
 * Whether the private computer can actually start on this machine.
 *
 * The promise above is the right promise, and on a machine without virtualization it is not true
 * yet. That is a fact about the machine, not about Mute, so it arrives as one quiet line under the
 * promise rather than as a weaker promise for everybody.
 */
function useRuntimeUnavailable(): boolean {
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let received = false;
    const read = (value: { runtime?: { phase?: string } } | undefined) => {
      received = true;
      setUnavailable(value?.runtime?.phase === 'error');
    };
    const unsubscribe = subscribeDesktopStatus((value) => read(value));
    void desktopStatus?.()
      ?.then((value) => {
        if (!received) read(value);
      })
      .catch(() => {});
    return unsubscribe;
  }, []);
  return unavailable;
}

export function Welcome({
  onNext,
  actionLabel = 'Get started',
  local = desktopRuntimeAvailable() ||
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname),
  secondary,
}: Omit<StepProps, 'ownerId'> & {
  actionLabel?: string;
  local?: boolean;
  /** The second way in, beside the one action: connecting to a server instead of this computer. */
  secondary?: { label: string; onClick(): void; disabled?: boolean };
}) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const surface =
        event.target === document.body || event.target === document.querySelector('.ob-main');
      if (event.key !== 'Enter' || !surface || event.repeat) return;
      onNext();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [onNext]);

  const runtimeUnavailable = useRuntimeUnavailable();

  return (
    <section className="ob-step ob-welcome">
      <div className="ob-welcome-stack">
        <div className="ob-welcome-disc" aria-hidden="true">
          <img src="/mute/plush.png" alt="" draggable={false} />
        </div>
        <div className="ob-welcome-panel">
          <h1 className="ob-welcome-heading">An assistant that finishes what you hand it.</h1>
          <p className="ob-welcome-copy">
            Ask in your own words. Mute plans the work, does it, and reports back.
          </p>
          <div className="ob-welcome-actions">
            <Button className="ob-welcome-primary" onClick={onNext}>
              {actionLabel}
              <ArrowRight size={16} aria-hidden="true" />
            </Button>
            {secondary && (
              <button
                type="button"
                className="ob-welcome-secondary"
                disabled={secondary.disabled}
                onClick={secondary.onClick}
              >
                {secondary.label}
              </button>
            )}
          </div>
          {runtimeUnavailable && (
            <p className="ob-welcome-caveat">
              On this machine: chat and apps only. Mute cannot start its workspace here.
            </p>
          )}
        </div>
        <ul className="ob-welcome-cards" aria-label="What Mute does">
          {surfaces.map((surface, index) => (
            <li
              key={surface.name}
              className="ob-welcome-card"
              style={{ '--card-delay': `${180 + index * 70}ms` } as CSSProperties}
            >
              <strong>{surface.name}</strong>
              <span>{surface.line}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

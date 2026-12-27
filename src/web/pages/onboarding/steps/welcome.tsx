import { useEffect, useState, type CSSProperties } from 'react';
import { DataSharing } from '../../../components/data-sharing';
import { Clock, MousePointerClick, ShieldCheck } from '../../../components/icons';
import { MuteGlyph } from '../../../components/motion';
import { Button } from '../../../components/ui';
import {
  desktopRuntimeAvailable,
  desktopStatus,
  subscribeDesktopStatus,
} from '../../../lib/desktop';
import type { StepProps } from '..';

function differentiators(local: boolean) {
  return [
    {
      icon: MousePointerClick,
      title: 'Takes work off your plate',
      text: `Ask in your own words. Mute plans the work, does it in its own workspace on your ${local ? 'computer' : 'server'}, and reports back.`,
    },
    {
      icon: ShieldCheck,
      title: 'Asks before it acts',
      text: 'Anything that can send, spend or change something waits for your yes.',
    },
    {
      icon: Clock,
      title: 'Keeps working while you’re away',
      text: 'Long tasks and schedules keep running, and Mute tells you when something is ready.',
    },
  ];
}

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
  usageShared,
  traces,
  actionLabel = 'Get started',
  local = desktopRuntimeAvailable() ||
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname),
}: Omit<StepProps, 'ownerId'> & { actionLabel?: string; local?: boolean }) {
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
      <div className="ob-welcome-content">
        <h1 className="ob-welcome-wordmark" aria-label="Mute">
          <MuteGlyph size={48} mode="bounce" className="ob-welcome-mark" />
          <span aria-hidden="true">Mute</span>
        </h1>
        <p className="ob-welcome-copy">An assistant that finishes what you hand it.</p>
        <ul className="ob-welcome-points">
          {differentiators(local).map(({ icon: Icon, title, text }, index) => (
            <li
              key={title}
              className="ob-welcome-point"
              style={{ '--point-delay': `${200 + index * 90}ms` } as CSSProperties}
            >
              <span className="ob-welcome-point-icon" aria-hidden="true">
                <Icon size={18} />
              </span>
              <span>
                <strong>{title}</strong>
                <span>{text}</span>
                {index === 0 && local && runtimeUnavailable && (
                  <span className="ob-welcome-caveat">
                    On this machine: chat and apps only. Mute cannot start its workspace here.
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
        {usageShared && (
          <p className="ob-welcome-usage">
            Share anonymous usage with the people who build Mute, so they can see where it gets
            stuck.
            <br />
            <DataSharing className="ob-link" usage traces={traces?.enabled} />
          </p>
        )}
        <Button onClick={onNext}>{actionLabel}</Button>
      </div>
    </section>
  );
}

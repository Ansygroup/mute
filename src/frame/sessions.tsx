/* The live region when more than one machine can be running: one numbered panel per session.

   Every panel reads the same sessions read, draws its own screen from its own browser id, and
   says what its own row says. Nothing here is a mockup: a panel with no picture says it has no
   picture, and a panel whose stream has not placed a pointer says it has no pointer yet rather
   than drawing one at zero. */
import { useEffect, useState } from 'react';
import {
  numberedSessions,
  pointerUnplaced,
  type NumberedSession,
} from '../shared/browser-sessions';
import { useSeam } from './use-server';
import { FrameScreen, LiveMachinePanel } from './live';
import { machineState, liveMachineEmpty, liveMachineScreenMissing } from './live-state';

type Read = {
  sessions?: unknown;
  machine?: { name: string; kind: 'container' | 'computer' };
};

export function Sessions() {
  const seam = useSeam();
  const [sessions, setSessions] = useState<unknown>(undefined);
  const [machineName, setMachineName] = useState('');
  const [visible, setVisible] = useState(() => !document.hidden);

  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);

  useEffect(() => {
    if (!visible) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch('/api/browser/sessions', { cache: 'no-store' });
        if (!response.ok) throw new Error('The sessions did not come back.');
        const next = (await response.json()) as Read;
        if (!stopped) {
          setSessions(next.sessions);
          setMachineName(next.machine?.name ?? '');
        }
      } catch {
        // A read that fails leaves the panels as they were. The blind sentence and its bound
        // belong to the single panel's own change; this grid keeps the last read it had.
      } finally {
        if (!stopped) timer = setTimeout(() => void poll(), 2_500);
      }
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [visible]);

  const panels = numberedSessions(sessions);
  if (!panels.length) return <aside className="live" data-empty="true" />;

  return (
    <div className="live-sessions" data-count={panels.length} data-alone={panels.length === 1}>
      {panels.map((panel) => (
        <SessionPanel
          key={panel.session.browserId}
          panel={panel}
          machine={machineName}
          // Stop stops the thread's turn, so it is offered only when there is one session and
          // that turn is the one on screen. With several, a Stop on the wrong panel would stop
          // work the owner did not point at, which is the lie this lane exists to remove.
          stoppable={panels.length === 1}
          onStop={() => void seam.stop().catch(() => {})}
          onGiveBack={() => {
            const turnId = panel.session.handoffTurnId;
            if (!turnId) return;
            void fetch('/api/browser-handoff/done', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ turnId }),
            }).catch(() => {});
          }}
        />
      ))}
    </div>
  );
}

function SessionPanel({
  panel,
  machine,
  stoppable,
  onStop,
  onGiveBack,
}: {
  panel: NumberedSession;
  machine: string;
  stoppable: boolean;
  onStop(): void;
  onGiveBack(): void;
}) {
  const { browserId, status, handoffTurnId } = panel.session;
  const [placed, setPlaced] = useState(false);
  const [shotFailed, setShotFailed] = useState(false);
  const [liveFailed, setLiveFailed] = useState(false);
  const state = machineState(status, machine, Boolean(handoffTurnId));

  const screen = liveFailed ? undefined : (
    <FrameScreen
      browserId={browserId}
      onFail={() => setLiveFailed(true)}
      onPointer={() => setPlaced(true)}
    />
  );
  const still = shotFailed ? undefined : (
    <img
      className="live-shot"
      src={`/api/browser/screen?browserId=${encodeURIComponent(browserId)}`}
      alt={`The screen of ${panel.session.title}`}
      draggable={false}
      onError={() => setShotFailed(true)}
    />
  );

  return (
    <section
      className="live-session"
      aria-label={`Session ${panel.number}: ${panel.session.title}`}
    >
      <p className="live-session-head">
        <span className="live-session-number" aria-hidden="true">
          {panel.number}
        </span>
        <span className="live-session-title">{panel.session.title}</span>
      </p>
      <LiveMachinePanel
        state={state}
        screen={screen ?? still}
        said={panel.session.title}
        empty={shotFailed || liveFailed ? liveMachineScreenMissing : liveMachineEmpty}
        onStop={stoppable && state.stoppable ? onStop : undefined}
        onGiveBack={state.handoff ? onGiveBack : undefined}
      />
      {!placed && <p className="live-session-pointer">{pointerUnplaced}</p>}
    </section>
  );
}

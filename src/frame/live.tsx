/* The live region's content: the machine the work is running on, its screen, its
   name, what it is doing, one control, and the way back from a handoff.

   It lives in the frame because the region does: it draws with the frame's own
   primitives, stops through the frame's own seam, and reads the same live protocol
   the rest of Mute reads (src/shared/browser-live.ts) with its own reader. Nothing
   here is a second protocol; it is the frame owning its own client. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  LiveMessageReader,
  liveBrowserDefaults,
  liveEventKind,
  liveFrameKind,
  type LiveBrowserEvent,
  type LivePoint,
  type LiveTarget,
} from '../shared/browser-live';
import { Live } from './primitives';
import { useSeam } from './use-server';
import {
  liveMachineEmpty,
  liveMachineHandoffEmpty,
  liveMachineSaid,
  liveMachineSaidOwnMachine,
  liveMachineScreenMissing,
  liveMachineStillRunning,
  machineState,
  running,
  type LiveMachineState,
} from './live-state';

type BrowserRead = {
  currentBrowser: { browserId: string; status: string } | null;
  live?: boolean;
  machine?: { name: string; kind: 'container' | 'computer' };
  handoff?: { turnId: string } | null;
};

async function read<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const said = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(said.error ?? 'That did not work.');
  }
  return (await response.json()) as T;
}

/** The panel with every fact handed to it, so each state can be read on its own. */
export function LiveMachinePanel({
  state,
  screen,
  stopping,
  said = liveMachineSaid,
  empty = liveMachineEmpty,
  onStop,
  onGiveBack,
}: {
  state: LiveMachineState;
  screen?: ReactNode;
  stopping?: boolean;
  said?: string;
  /** What the window says when there is no picture to put in it. */
  empty?: string;
  onStop?: () => void;
  onGiveBack?: () => void;
}) {
  const action = state.handoff ? (
    <button className="live-give-back" onClick={onGiveBack} type="button">
      Give it back
    </button>
  ) : state.stoppable ? (
    <button className="live-stop" onClick={onStop} disabled={stopping} type="button">
      {stopping ? 'Stopping…' : 'Stop'}
    </button>
  ) : undefined;
  return (
    <Live title={state.name} note={state.note} action={action} pointer={false} said={said}>
      {screen ?? <p className="live-empty">{state.handoff ? liveMachineHandoffEmpty : empty}</p>}
    </Live>
  );
}

/** The screen itself: the same live frames the browser page shows, read here. */
export function FrameScreen({
  browserId,
  onFail,
  onPointer,
}: {
  browserId: string;
  onFail(): void;
  /** Called the first time the stream places a pointer, so a panel can stop saying it has none. */
  onPointer?(): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState('');
  const fail = useRef(onFail);
  fail.current = onFail;

  useEffect(() => {
    const controller = new AbortController();
    let drawing = false;
    let pending: Uint8Array<ArrayBuffer> | undefined;
    let heard = Date.now();
    const place = (point: LivePoint | undefined) => {
      const node = pointer.current;
      if (!node || !point) return;
      node.style.left = `${point.x * 100}%`;
      node.style.top = `${point.y * 100}%`;
      node.hidden = false;
      onPointer?.();
    };
    // The step in the snapshot's own words: the role, the name, and the id the model used.
    const named = (event: LiveBrowserEvent) => {
      const target = (event as { target?: LiveTarget }).target;
      return target ? ` · ${target.role} “${target.name}” · ${target.ref}` : '';
    };
    const handle = (event: LiveBrowserEvent) => {
      switch (event.type) {
        case 'pointer':
        case 'drag':
        case 'click':
          place(event.points[0]);
          if (event.type === 'click') setNote(`Mute clicked${named(event)}.`);
          return;
        case 'typing':
          place(event.point);
          setNote(`Mute is typing${named(event)}.`);
          return;
        case 'scroll':
          setNote(`Mute scrolled ${event.direction}${named(event)}.`);
          return;
        case 'key':
          setNote(
            event.key
              ? `Mute pressed ${event.key}${named(event)}.`
              : `Mute pressed a key${named(event)}.`,
          );
          return;
        case 'navigate':
          setNote('Mute opened a page.');
          return;
        case 'paused':
          fail.current();
          return;
        default:
          return;
      }
    };
    const draw = async (bytes: Uint8Array<ArrayBuffer>) => {
      if (drawing) {
        pending = bytes;
        return;
      }
      drawing = true;
      try {
        for (
          let next: Uint8Array<ArrayBuffer> | undefined = bytes;
          next;
          next = pending, pending = undefined
        ) {
          const bitmap = await createImageBitmap(new Blob([next], { type: 'image/jpeg' }));
          const node = canvas.current;
          if (!node || controller.signal.aborted) return bitmap.close();
          if (node.width !== bitmap.width) node.width = bitmap.width;
          if (node.height !== bitmap.height) node.height = bitmap.height;
          node.getContext('2d')?.drawImage(bitmap, 0, 0);
          bitmap.close();
        }
      } finally {
        drawing = false;
      }
    };
    void (async () => {
      try {
        // One stream per panel: a numbered panel watches its own machine, not whichever one
        // the thread happens to be on.
        const response = await fetch(
          `/api/browser/live?browserId=${encodeURIComponent(browserId)}`,
          {
            cache: 'no-store',
            credentials: 'same-origin',
            signal: controller.signal,
          },
        );
        if (!response.ok || !response.body) return fail.current();
        const reader = response.body.getReader();
        const messages = new LiveMessageReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          heard = Date.now();
          for (const message of messages.push(value)) {
            if (message.kind === liveFrameKind) void draw(message.payload);
            else if (message.kind === liveEventKind)
              handle(JSON.parse(new TextDecoder().decode(message.payload)) as LiveBrowserEvent);
          }
        }
        if (!controller.signal.aborted) fail.current();
      } catch {
        if (!controller.signal.aborted) fail.current();
      }
    })();
    const stalled = setInterval(() => {
      if (Date.now() - heard < liveBrowserDefaults.stallMs) return;
      controller.abort();
      fail.current();
    }, 1_000);
    return () => {
      controller.abort();
      clearInterval(stalled);
    };
  }, [browserId]);

  return (
    <div className="frame-live">
      <canvas ref={canvas} role="img" aria-label="The screen of the machine running this work" />
      <div className="frame-cursor" ref={pointer} hidden aria-hidden="true">
        <svg viewBox="0 0 16 16" width="18" height="18">
          <path d="M2 1l11 7-5 1-2 5z" fill="currentColor" stroke="var(--background)" />
        </svg>
      </div>
      {note && <p className="frame-note">{note}</p>}
      <p className="sr-only" aria-live="polite">
        {note}
      </p>
    </div>
  );
}

/** The panel, fed by the server: the machine's name, the work's status, its screen. */
export function LiveMachine() {
  const seam = useSeam();
  const [view, setView] = useState<BrowserRead | null>(null);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [liveFailed, setLiveFailed] = useState(false);
  const [shotFailed, setShotFailed] = useState(false);
  const [shot, setShot] = useState(0);
  const [visible, setVisible] = useState(() => !document.hidden);
  const browser = view?.currentBrowser ?? null;
  const browserId = browser?.browserId;
  const handoff = view?.handoff ?? null;

  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);

  // A hidden tab asks for nothing: the panel keeps what it last knew, and reads again
  // the moment it is looked at.
  useEffect(() => {
    if (!visible) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await read<BrowserRead>('/api/browser');
        if (!stopped) setView(next);
      } catch {
        // The panel keeps what it last knew rather than emptying itself.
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

  useEffect(() => {
    setLiveFailed(false);
    setShotFailed(false);
    setShot(0);
  }, [browserId]);

  // A picture that does not come back is retried on the next tick, and until one does
  // the window says so in words rather than showing a broken image.
  useEffect(() => setShotFailed(false), [shot]);

  // Without a live stream — turned off, or failed — the panel shows the last picture the
  // server took, at a rate the capture keeps up with. If none comes back the window keeps
  // its sentence rather than inventing one.
  useEffect(() => {
    if (!browserId || (view?.live && !liveFailed) || !visible) return;
    const timer = setInterval(() => setShot((count) => count + 1), 2_000);
    return () => clearInterval(timer);
  }, [browserId, view?.live, liveFailed, visible]);

  const state = machineState(browser?.status, view?.machine?.name ?? '', Boolean(handoff));

  async function stop() {
    setStopping(true);
    try {
      await seam.stop();
      // What the server says next is the answer, not the press.
      const after = await read<BrowserRead>('/api/browser').catch(() => undefined);
      setError(running(after?.currentBrowser?.status) ? liveMachineStillRunning : '');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setStopping(false);
    }
  }

  async function giveBack() {
    if (!handoff) return;
    try {
      await read('/api/browser-handoff/done', { turnId: handoff.turnId });
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  const screen =
    browserId && view?.live && !liveFailed ? (
      <FrameScreen browserId={browserId} onFail={() => setLiveFailed(true)} />
    ) : browserId && browser?.status !== 'cancelled' && !shotFailed ? (
      <img
        className="live-shot"
        src={`/api/browser/screen?at=${shot}`}
        alt="The screen of the machine running this work"
        draggable={false}
        onError={() => setShotFailed(true)}
      />
    ) : undefined;

  return (
    <div className="live-machine">
      <LiveMachinePanel
        state={state}
        screen={screen}
        stopping={stopping}
        said={view?.machine?.kind === 'container' ? liveMachineSaidOwnMachine : liveMachineSaid}
        empty={browserId && shotFailed ? liveMachineScreenMissing : liveMachineEmpty}
        onStop={() => void stop()}
        onGiveBack={() => void giveBack()}
      />
      {error && (
        <p className="live-said" role="status">
          {error}
        </p>
      )}
    </div>
  );
}

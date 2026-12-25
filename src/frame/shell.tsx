/* The shell. Four regions, in this order, always: the mark, the page, the live
   region, the voice. A page renders inside the shell and owns nothing else. The
   shell owns the one seam to the server, the route change, the index, and the
   way out of a page that has unsaved changes. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { INDEX_ORDER, ROUTES, routeFor, type Route } from './routes';
import { SeamContext, useServer, type EventsTransport } from './use-server';
import {
  joinHeard,
  voiceHint,
  voiceHold,
  voicePrepareFailedLine,
  voiceSends,
  voiceUnsentLine,
} from './voice';
import { turnInFlight } from './turn';
import { createListen, listenHint, sendListenTurn, type ListenState } from './listen';
import {
  createHear,
  hearError,
  hearPrepareDeadlineMs,
  hearPrepareEveryMs,
  hearStatusAttempts,
  hearStatusDelayMs,
  type Hear,
} from './hear';

type LiveSlot = ReactNode | null;

const LiveContext = createContext<{ setLive: (node: LiveSlot) => void }>({ setLive: () => {} });

/* The mark: five bars, from the official artwork's own 134x100 geometry, in the same 48-unit box
   and with the same transform as `src/web/components/brand.tsx`. The frame may not import web -
   the architecture check refuses it in both directions - so the geometry is duplicated rather
   than shared, and brand.tsx is the source of truth: if the artwork moves, that file moves first
   and this one follows. The viewBox crops the 48-unit box to the artwork's own bounds, so the
   height CSS sets is the height of the bars rather than of the padding around them. */
function Mark() {
  return (
    <svg viewBox="6 10.567 36 26.866" fill="currentColor" aria-hidden focusable="false">
      <g transform="translate(6 10.567) scale(0.268657)">
        <path d="M8.000,37.000 h0.000 a8.000,8.000 0 0 1 8.000,8.000 v10.000 a8.000,8.000 0 0 1 -8.000,8.000 h-0.000 a8.000,8.000 0 0 1 -8.000,-8.000 v-10.000 a8.000,8.000 0 0 1 8.000,-8.000 ZM36.500,21.000 h0.000 a9.000,9.000 0 0 1 9.000,9.000 v40.000 a9.000,9.000 0 0 1 -9.000,9.000 h-0.000 a9.000,9.000 0 0 1 -9.000,-9.000 v-40.000 a9.000,9.000 0 0 1 9.000,-9.000 ZM67.000,0.000 h0.000 a10.000,10.000 0 0 1 10.000,10.000 v80.000 a10.000,10.000 0 0 1 -10.000,10.000 h-0.000 a10.000,10.000 0 0 1 -10.000,-10.000 v-80.000 a10.000,10.000 0 0 1 10.000,-10.000 ZM97.500,21.000 h0.000 a9.000,9.000 0 0 1 9.000,9.000 v40.000 a9.000,9.000 0 0 1 -9.000,9.000 h-0.000 a9.000,9.000 0 0 1 -9.000,-9.000 v-40.000 a9.000,9.000 0 0 1 9.000,-9.000 ZM126.000,37.000 h0.000 a8.000,8.000 0 0 1 8.000,8.000 v10.000 a8.000,8.000 0 0 1 -8.000,8.000 h-0.000 a8.000,8.000 0 0 1 -8.000,-8.000 v-10.000 a8.000,8.000 0 0 1 8.000,-8.000 Z" />
      </g>
    </svg>
  );
}

/** A page claims the live region while it is mounted. Only one page at a time may. */
export function useLiveRegion(node: LiveSlot) {
  const { setLive } = useContext(LiveContext);
  useEffect(() => {
    setLive(node);
    return () => setLive(null);
  }, [node, setLive]);
}

type Guard = { blocked: boolean; describe: () => string } | null;
const GuardContext = createContext<{ setGuard: (guard: Guard) => void }>({ setGuard: () => {} });

/** A page with unsaved changes registers here. The shell holds the route change. */
export function useUnsavedGuard(blocked: boolean, describe: () => string) {
  const { setGuard } = useContext(GuardContext);
  useEffect(() => {
    setGuard({ blocked, describe });
    return () => setGuard(null);
  }, [blocked, describe, setGuard]);
}

function navigate(path: string) {
  if (path === window.location.pathname) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function Shell({
  children,
  transport,
  live,
}: {
  children: (route: Route) => ReactNode;
  transport?: EventsTransport;
  /** What the region shows when no page has claimed it: the machine. */
  live?: ReactNode;
}) {
  const seam = useServer(transport);
  const [path, setPath] = useState(() => window.location.pathname);
  const [indexOpen, setIndexOpen] = useState(false);
  const [claimed, setLive] = useState<LiveSlot>(null);
  const [guard, setGuard] = useState<Guard>(null);
  const [heldPath, setHeldPath] = useState<string | null>(null);
  const route = useMemo(() => routeFor(path), [path]);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = useCallback(
    (next: string) => {
      // The exit guard: a page with unsaved changes holds the route change until
      // The person decides. The old shell's behaviour, kept, and answered by
      // Voice or by Escape rather than by a pair of buttons.
      if (guard?.blocked) {
        setHeldPath(next);
        return;
      }
      setIndexOpen(false);
      navigate(next);
    },
    [guard],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIndexOpen((open) => !open);
        return;
      }
      if (event.key === 'Escape') {
        setIndexOpen(false);
        setHeldPath(null);
        return;
      }
      if (indexOpen && /^[1-8]$/.test(event.key)) {
        const target = ROUTES[Number(event.key) - 1];
        if (target) go(target.path);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, indexOpen]);

  if (!route) {
    return (
      <div className="shell">
        <header className="mark" role="button" tabIndex={0} onClick={() => setIndexOpen(true)}>
          <span className="glyph">
            <Mark />
          </span>
          <span className="word">Mute</span>
        </header>
        <main className="page" data-align="center">
          <div className="page-body frame-page">
            <section className="empty">
              <h1>There is nothing at this address.</h1>
              <p className="lead">The mark opens everything there is.</p>
            </section>
          </div>
        </main>
        <aside className="live" data-empty="true" />
        <Voice />
      </div>
    );
  }

  // A page's claim wins. Failing that, a route that allows a live region gets the
  // node the composition root handed the shell, so the region never collapses to
  // nothing while there is a machine to show.
  const region = claimed ?? (route.live ? live : null);

  return (
    <SeamContext.Provider value={seam}>
      <LiveContext.Provider value={{ setLive }}>
        <GuardContext.Provider value={{ setGuard }}>
          <div className="shell">
            <header
              className="mark"
              role="button"
              tabIndex={0}
              aria-label="Everything you can open"
              onClick={() => setIndexOpen(true)}
              onKeyDown={(event) => event.key === 'Enter' && setIndexOpen(true)}
            >
              <span className="glyph">
                <Mark />
              </span>
              <span className="word">Mute</span>
            </header>

            <main className="page" data-wide={route.group !== 'talk'}>
              <div className="page-body">
                {route.built === false ? <NotYet route={route} /> : children(route)}
              </div>
            </main>

            <aside className="live" data-empty={!region}>
              {region}
            </aside>

            <Voice />

            {indexOpen && <Index onGo={go} onClose={() => setIndexOpen(false)} />}

            {heldPath && guard && (
              <div className="unsaved" role="alertdialog" aria-label="Unsaved changes">
                <p>{guard.describe()}</p>
                <p className="unsaved-say">
                  Say “leave” to go and lose them, or “stay” to keep editing. Escape stays.
                </p>
              </div>
            )}
          </div>
        </GuardContext.Provider>
      </LiveContext.Provider>
    </SeamContext.Provider>
  );
}

/* A route in the table is a promise that the address resolves. Until the page
   exists it renders this, not a blank: what the page will be, and the way back.
   An empty page or a 404 breaks the promise; "not built yet" keeps it. */
function NotYet({ route }: { route: Route }) {
  return (
    <div className="frame-page">
      <section className="empty">
        <h1>Not built yet.</h1>
        <p className="lead">
          {route.label.replace(' > ', ' in ')} is in the route table and has no page yet. Everything
          else is where it was, and the mark still opens all of it.
        </p>
      </section>
    </div>
  );
}

/* The index: the destinations without a sidebar. Rows are links, not buttons. */
function Index({ onGo, onClose }: { onGo: (path: string) => void; onClose: () => void }) {
  const ordered = INDEX_ORDER.flatMap((group) => ROUTES.filter((route) => route.group === group));
  return (
    <div className="index-layer" onClick={onClose}>
      <div className="page-body index" onClick={(event) => event.stopPropagation()}>
        <span className="kicker">Everywhere you can go</span>
        <ul>
          {ordered.map((route, position) => (
            <li key={route.path} onClick={() => onGo(route.path)}>
              <span className="name">{route.label.split(' > ').pop()}</span>
              <span className="what">{route.label.includes(' > ') ? 'Settings' : ''}</span>
              <span className="key">{position < 8 ? position + 1 : ''}</span>
            </li>
          ))}
        </ul>
        <p className="note">
          Or say the name. The mark opens this anywhere, and ⌘K does the same from the keyboard.
        </p>
      </div>
    </div>
  );
}

/* The voice bar. The circle is the only control on the surface, and this is the
   one composer every page uses. No page may render its own.

   It hears through ./hear.ts, which is the frame's own client for the same session
   protocol the app's composer speaks: the frame is the browser layer beside web, not
   a part of it, and the architecture map keeps the two from importing each other. What
   the bar says is worked out in ./voice.ts, so the states can be read without a browser
   and without a microphone: a build that cannot hear says so, rather than inviting a
   hold that would send nothing. */
/* Whether this machine listens without a button. A microphone is a fact about the machine
   rather than about the account, so the switch is kept in the page's own storage instead of
   with the server's preferences, and the settings page writes the same key. */
const listenKey = 'mute.listen';

function listenWanted() {
  try {
    return localStorage.getItem(listenKey) === 'on';
  } catch {
    return false;
  }
}

export function Voice() {
  const seam = useContext(SeamContext);
  const seamRef = useRef(seam);
  seamRef.current = seam;
  const [listening, setListening] = useState<ListenState>('off');
  const hear = useRef<Hear | null>(null);
  const heard = useRef('');
  const statusRef = useRef<'unknown' | 'yes' | 'no' | 'unreachable'>('unknown');
  const [status, setStatus] = useState<'unknown' | 'yes' | 'no' | 'unreachable'>('unknown');
  const [preparing, setPreparing] = useState<{ progress?: number } | null>(null);
  const [recording, setRecording] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const settle = (next: 'unknown' | 'yes' | 'no' | 'unreachable') => {
    statusRef.current = next;
    setStatus(next);
  };

  useEffect(() => {
    const client = createHear();
    hear.current = client;
    let live = true;
    let timer: number | undefined;

    /* The recogniser is fetched the moment the build says it can hear, not when the first
       person holds the circle: a first-use download discovered mid-sentence is the whole
       feature failing at the one moment it was needed. */
    const prepare = async () => {
      const state = await client.input();
      if (!live || state.state === 'ready') return;
      setPreparing({ progress: state.progress });
      void client.prepare();
      const started = Date.now();
      const tick = async () => {
        if (!live) return;
        const next = await client.input();
        if (!live) return;
        if (next.state === 'ready') {
          setPreparing(null);
          return;
        }
        if (next.state === 'failed') {
          setPreparing(null);
          setError(voicePrepareFailedLine);
          return;
        }
        setPreparing({ progress: next.progress });
        // The server's own deadline for the download is twenty minutes; past it the bar
        // stops reporting progress rather than promising something that has stopped.
        if (Date.now() - started < hearPrepareDeadlineMs)
          timer = window.setTimeout(tick, hearPrepareEveryMs);
        else setPreparing(null);
      };
      timer = window.setTimeout(tick, hearPrepareEveryMs);
    };

    const readStatus = async () => {
      for (let attempt = 0; attempt < hearStatusAttempts; attempt += 1) {
        if (!live) return;
        const wait = hearStatusDelayMs(attempt);
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
        if (!live) return;
        const answer = await client.status();
        if (!live) return;
        if (answer === 'unreachable') continue;
        settle(answer);
        if (answer === 'yes') void prepare();
        return;
      }
      if (live) settle('unreachable');
    };

    void readStatus();
    // A read that failed once is asked again when the person comes back to the window,
    // instead of leaving the circle deaf for the rest of the session.
    const recheck = () => {
      if (document.visibilityState !== 'visible') return;
      if (statusRef.current !== 'unreachable') return;
      settle('unknown');
      void readStatus();
    };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
    return () => {
      live = false;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('focus', recheck);
      void client.stop();
    };
  }, []);

  // A turn being worked on makes the circle a stop, and the seam's own read says when
  // one is: the same turns the page draws, not a second idea of what Mute is doing. A read that
  // did not come back is not evidence of a turn: the bar says it cannot tell rather than drawing
  // work in flight from a snapshot it could not refresh.
  const thread = seam !== null;
  const unknown = seam?.stale === true;
  const working = !unknown && turnInFlight(seam?.state?.turns) !== null;
  const checked = status !== 'unknown';
  const available = status === 'yes';
  const statusFailed = status === 'unreachable';
  const action = voiceHold({
    thread,
    checked,
    available,
    statusFailed,
    preparing: preparing ?? undefined,
    sending,
    working,
    unknown,
  });
  const hint = voiceHint({
    thread,
    checked,
    available,
    statusFailed,
    preparing: preparing ?? undefined,
    recording,
    sending,
    working,
    unknown,
    error,
    text,
  });

  const hold = () => {
    const client = hear.current;
    // While the microphone is already open, the circle is a state rather than a button:
    // holding it would open a second recording of the same room.
    if (!seam || action === 'none' || open) return;
    if (action === 'stop') {
      void seam.stop().catch((cause: Error) => setError(cause.message));
      return;
    }
    if (!client) return;
    heard.current = '';
    setText('');
    setError('');
    client
      .start((line) => {
        heard.current = joinHeard(heard.current, line);
        setText(heard.current);
      })
      .then(() => setRecording(true))
      .catch((cause) => setError(hearError(cause)));
  };

  const release = async () => {
    const client = hear.current;
    if (client) {
      await client.stop();
      setRecording(false);
    }
    const spoken = heard.current.trim();
    if (!seam || !voiceSends(spoken)) return;
    setSending(true);
    try {
      await seam.send(spoken);
      heard.current = '';
      setText('');
      setError('');
    } catch (cause) {
      setError((cause as Error).message || voiceUnsentLine);
    } finally {
      setSending(false);
    }
  };

  /* The microphone that is already open. A turn it hears is sent the way a held one is,
     through the same seam and to the same thread, because the person switched this on to
     talk without pressing. The switch's line says what else a microphone in a room hears. */
  useEffect(() => {
    if (!available || !listenWanted()) return;
    let live = true;
    const client = createListen({
      state: (state, line) => {
        if (!live) return;
        setListening(state);
        if (line) setError(line);
      },
      turn: (bytes) => {
        void sendListenTurn(bytes)
          .then((spoken) => {
            const line = spoken.trim();
            const current = seamRef.current;
            if (!live || !current || !voiceSends(line)) return;
            return current.send(line);
          })
          .catch((cause: Error) => {
            if (live) setError(cause.message || voiceUnsentLine);
          });
      },
    });
    void client.start();
    return () => {
      live = false;
      setListening('off');
      void client.stop();
    };
  }, [available]);

  const open = listening === 'listening';
  const shape =
    working || sending
      ? 'working'
      : recording
        ? 'held'
        : open && action !== 'none'
          ? 'listening'
          : action !== 'none'
            ? 'idle'
            : 'off';
  /* The hint under the circle: the bar's own words for a hold, and its own for an open
     microphone, which is not waiting to be pressed and says so. */
  const shownHint =
    open && !recording && !sending && !working && !error && !text
      ? { tone: 'quiet' as const, text: listenHint }
      : hint;

  return (
    <div className="voice">
      {text && <p className="transcript">{text}</p>}
      <span
        className="circle"
        data-state={shape}
        role="button"
        tabIndex={action !== 'none' && !open ? 0 : -1}
        aria-label={
          open
            ? 'Listening for a voice'
            : action === 'stop'
              ? 'Hold to stop'
              : action === 'hear'
                ? 'Hold to talk'
                : statusFailed
                  ? 'Mute did not answer, so this build cannot be asked whether it can hear'
                  : preparing
                    ? 'Getting the voice ready'
                    : thread
                      ? 'This build cannot hear'
                      : 'Nothing to talk to at this address'
        }
        aria-disabled={action === 'none' || open}
        onPointerDown={hold}
        onPointerUp={() => void release()}
        onPointerCancel={() => void release()}
        onKeyDown={(event) => {
          if (event.key !== ' ' && event.key !== 'Enter') return;
          event.preventDefault();
          hold();
        }}
        onKeyUp={(event) => {
          if (event.key !== ' ' && event.key !== 'Enter') return;
          event.preventDefault();
          void release();
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </span>
      <span className="hint" data-tone={shownHint.tone}>
        {shownHint.text}
      </span>
    </div>
  );
}

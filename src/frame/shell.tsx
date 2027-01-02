/* The shell. Four regions, in this order: the mark, the page, the live region,
   and the voice when the owner has turned voice input on. A page renders inside
   the shell and owns nothing else. The shell owns the one seam to the server, the
   route change, the index, and the way out of a page that has unsaved changes. */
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
  voicePrepareRetryDelay,
  voicePrepareShowsRefusal,
  voiceSends,
  voiceUnsentLine,
} from './voice';
import { turnInFlight } from './turn';
import {
  createHear,
  hearError,
  hearPrepareDeadlineMs,
  hearPrepareEveryMs,
  hearStatusAttempts,
  hearStatusDelayMs,
  shouldAskForModel,
  stallClock,
  type Hear,
  type HearInput,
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
  // The voice region exists only once the owner has turned voice input on and
  // setup is finished. Until the status read proves that, the page owns the
  // whole height: no microphone over setup, and nothing preparing behind it.
  const [voiceVisible, setVoiceVisible] = useState(false);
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
      <div className="shell" data-voice={voiceVisible ? 'on' : 'off'}>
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
        <Voice path={path} onVisible={setVoiceVisible} />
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
          <div className="shell" data-voice={voiceVisible ? 'on' : 'off'}>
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

            <Voice path={path} onVisible={setVoiceVisible} />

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
export function Voice({
  path,
  onVisible,
}: {
  path: string;
  onVisible: (visible: boolean) => void;
}) {
  const seam = useContext(SeamContext);
  const hear = useRef<Hear | null>(null);
  const heard = useRef('');
  type Status = 'unknown' | 'yes' | 'no' | 'off' | 'setup' | 'unreachable';
  const statusRef = useRef<Status>('unknown');
  const [status, setStatus] = useState<Status>('unknown');
  const [preparing, setPreparing] = useState<{
    progress?: number;
    stalledMs?: number;
    overdue?: boolean;
  } | null>(null);
  /* The last percentage a download reported, kept after the download itself is gone: a stopped
     download can only be described if the bar remembers where it got to. */
  const lastProgress = useRef<number | undefined>(undefined);
  const [stopped, setStopped] = useState<{ progress?: number } | null>(null);
  const [recording, setRecording] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const settle = (next: Status) => {
    statusRef.current = next;
    setStatus(next);
  };

  useEffect(() => {
    const client = createHear();
    hear.current = client;
    let live = true;
    let timer: number | undefined;
    let retry: number | undefined;
    let polling = false;

    /* The recogniser is fetched the moment the build says it can hear, not when the first
       person holds the circle: a first-use download discovered mid-sentence is the whole
       feature failing at the one moment it was needed. */
    const stopPoll = () => {
      polling = false;
      if (timer) window.clearInterval(timer);
      timer = undefined;
    };
    const prepare = async (attempt = 0) => {
      if (attempt === 0) setStopped(null);
      const state = await client.input();
      /* Only "the recogniser is here" stops the ask. A read that did not come back used to be
         reported as that answer, so the one request that starts the download was skipped and
         nothing said why - see `shouldAskForModel`. */
      if (!live || !shouldAskForModel(state)) return;
      if (typeof state.progress === 'number') lastProgress.current = state.progress;
      setPreparing({ progress: state.progress });
      /* The engine's own answer, not just the poll: when it decides nothing needs preparing it
         says so at once, and a bar that kept saying "getting ready" would be claiming a wait
         nobody started. A download that did start answers this only when it is over, by which
         time the poll has already said what happened. */
      void client.prepare().then((answer) => {
        if (!live) return;
        if (answer.state === 'idle') {
          stopPoll();
          setPreparing(null);
          /* A download that had a number and then answered "nothing to prepare" stopped where it
             was. Saying so is the difference between a bar that reports a stopped download and one
             that quietly goes back to inviting a hold. */
          if (lastProgress.current !== undefined) setStopped({ progress: lastProgress.current });
          return;
        }
        if (answer.state !== 'failed') return;
        /* A prepare that did not reach the engine is not a download in progress.
           It used to be reported as one - `prepare()` answered true for a refusal and for a
           rejection - so the bar said "Getting the voice ready" with nothing behind it, forever,
           and nothing anywhere said why. Now the bar stops claiming the wait, says the voice could
           not be got ready, and asks again on a growing delay a few times: once is not enough for
           an engine that was still coming up, and every render would be a loop.

           A refusal that is going to be asked again is not shown at all. The route refuses with a
           403 while voice input is off, and the first ask after the page turns it on is refused
           against a preference that has not been written yet - so the bar used to tell a person to
           turn on the thing they had just turned on, with the retry already pending. Nothing is
           said and the bar keeps getting the voice ready, which is true: the ask is outstanding. */
        const refusal = voicePrepareShowsRefusal({ attempt, answer });
        const delay = voicePrepareRetryDelay(attempt);
        if (refusal !== null) {
          stopPoll();
          setPreparing(null);
          /* A refusal with a percentage already on the bar is a download that stopped, and that is
             the more useful sentence: the engine's own refusal says what went wrong, not how far
             the download came before it did. */
          if (lastProgress.current !== undefined) setStopped({ progress: lastProgress.current });
          else setError(refusal);
        }
        if (delay === null) {
          /*
           * Giving up is a fact, and it was the only one this path kept to itself: the retries
           * stopped and the bar went on saying nothing, so an app that had stopped asking for the
           * model looked like an app that did not have voice.
           */
          stopPoll();
          setPreparing(null);
          setError(
            'Mute stopped asking for the voice model. Turn voice input off and on in Settings, Voice and audio, to ask again.',
          );
          return;
        }
        retry = window.setTimeout(() => {
          if (live) void prepare(attempt + 1);
        }, delay);
      });
      if (polling) return;
      polling = true;
      /* One clock that runs until the download ends, not a chain that each answer re-arms: a
         read that fails or hangs must not be able to stop the bar from noticing that nothing is
         moving. */
      let clock: { since: number; progress?: number; state: HearInput['state'] } = {
        since: Date.now(),
        progress: state.progress,
        state: state.state,
      };
      const beganAt = Date.now();
      const tick = async () => {
        if (!live) return;
        const next = await client.input().catch(() => null);
        if (!live || !next) return;
        /* A read that did not come back is not evidence that the download stopped, and it is not
           evidence that it kept going either. The bar says nothing new, and the stall clock is
           restarted: the window the bar was blind for is not a window the download was stopped
           for, and reporting it as one is a stall that never happened. */
        if (next.state === 'unknown') {
          clock = stallClock(clock, next, Date.now());
          return;
        }
        if (next.state === 'ready') {
          lastProgress.current = undefined;
          setStopped(null);
          setPreparing(null);
          stopPoll();
          return;
        }
        if (next.state === 'failed') {
          setPreparing(null);
          if (lastProgress.current !== undefined) setStopped({ progress: lastProgress.current });
          else setError(voicePrepareFailedLine);
          stopPoll();
          return;
        }
        /* A change of state is a change of what the bar can say: the poll may move from one
           in-progress state to another, and the clock that decides "stopped moving" starts again
           when the thing being measured changes. Without this the clock only ever started at the
           first poll for an engine that reports no percentage, so the line for that case became
           unreachable after ten seconds. */
        if (next.state === 'downloading' && typeof next.progress === 'number')
          lastProgress.current = next.progress;
        clock = stallClock(clock, next, Date.now());
        setPreparing({
          progress: next.progress,
          stalledMs: Date.now() - clock.since,
          /* The ceiling is a separate clock from the stall clock on purpose: one asks "has this
             stopped", the other "has this taken unreasonably long", and they deserve different
             sentences. The bar keeps running at the ceiling rather than going quiet, because a
             download that is still going and a bar that has given up look the same to the person
             waiting, and only one of them is true. */
          overdue: Date.now() - beganAt >= hearPrepareDeadlineMs,
        });
      };
      timer = window.setInterval(() => void tick(), hearPrepareEveryMs);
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
    // The switch in voice settings announces itself, so turning voice input on
    // or off takes effect here at once, with no reload and no second question.
    const changed = () => {
      settle('unknown');
      void readStatus();
      /*
       * And ask again, not only read again.
       *
       * The retries above stop after a few attempts, and until now nothing restarted them: turning
       * voice input on re-read the status and drew the bar, but never posted the prepare, so the one
       * moment a person can make the download possible was the one moment nothing asked for it. A
       * first run turns voice on after the app has already given up, which is why a fresh profile
       * could sit in `not_downloaded` with an empty engine log.
       */
      void prepare();
    };
    window.addEventListener('mute:voice-input-changed', changed);
    return () => {
      live = false;
      if (timer) window.clearInterval(timer);
      if (retry) window.clearTimeout(retry);
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('focus', recheck);
      window.removeEventListener('mute:voice-input-changed', changed);
      void client.stop();
    };
    // A route change is the other moment the answer can change: setup finishing
    // is one, and the bar must not stay hidden, or appear, on a stale read.
  }, [path]);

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
    stopped: stopped ?? undefined,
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
    stopped: stopped ?? undefined,
    recording,
    sending,
    working,
    unknown,
    error,
    text,
  });

  const hold = () => {
    const client = hear.current;
    if (!seam || action === 'none') return;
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

  const shape =
    working || sending ? 'working' : recording ? 'held' : action !== 'none' ? 'idle' : 'off';

  // Off, setup, and not-yet-known draw nothing. A turn already working keeps
  // its stop, which is not a microphone and must not vanish with the switch.
  const visible = status === 'yes' || status === 'no' || working;
  useEffect(() => {
    onVisible(visible);
  }, [visible, onVisible]);
  if (!visible) return null;

  return (
    <div className="voice">
      {text && <p className="transcript">{text}</p>}
      <span
        className="circle"
        data-state={shape}
        role="button"
        tabIndex={action !== 'none' ? 0 : -1}
        aria-label={
          action === 'stop'
            ? 'Hold to stop'
            : action === 'hear'
              ? 'Hold to talk'
              : statusFailed
                ? 'Mute did not answer, so this build cannot be asked whether it can hear'
                : preparing
                  ? 'Getting the voice ready'
                  : stopped
                    ? 'The voice download stopped, so this build cannot hear yet'
                    : thread
                      ? 'This build cannot hear'
                      : 'Nothing to talk to at this address'
        }
        aria-disabled={action === 'none'}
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
      <span className="hint" data-tone={hint.tone}>
        {hint.text}
      </span>
    </div>
  );
}

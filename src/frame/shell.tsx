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

type LiveSlot = ReactNode | null;

const LiveContext = createContext<{ setLive: (node: LiveSlot) => void }>({ setLive: () => {} });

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
}: {
  children: (route: Route) => ReactNode;
  transport?: EventsTransport;
}) {
  const seam = useServer(transport);
  const [path, setPath] = useState(() => window.location.pathname);
  const [indexOpen, setIndexOpen] = useState(false);
  const [live, setLive] = useState<LiveSlot>(null);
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
            <i />
            <i />
          </span>
          <span className="word">Mute</span>
        </header>
        <main className="page" data-align="center">
          <div className="page-body">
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
                <i />
                <i />
              </span>
              <span className="word">Mute</span>
            </header>

            <main className="page" data-wide={route.group !== 'talk'}>
              <div className="page-body">
                {route.built === false ? <NotYet route={route} /> : children(route)}
              </div>
            </main>

            <aside className="live" data-empty={!live}>
              {live}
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
    <section className="empty">
      <h1>Not built yet.</h1>
      <p className="lead">
        {route.label.replace(' > ', ' in ')} is in the route table and has no page yet. Everything
        else is where it was, and the mark still opens all of it.
      </p>
    </section>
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
   one composer every page uses. No page may render its own. */
export function Voice() {
  const seam = useContext(SeamContext);
  const [state, setState] = useState<'idle' | 'listening' | 'working'>('idle');
  const [transcript, setTranscript] = useState('');
  const holdTimer = useRef<number | null>(null);

  const down = () => {
    holdTimer.current = window.setTimeout(() => setState('listening'), 120);
  };
  const up = () => {
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
    if (state === 'listening' && transcript.trim() && seam) {
      setState('working');
      void seam.send(transcript.trim()).finally(() => setState('idle'));
      setTranscript('');
      return;
    }
    setState('idle');
  };

  return (
    <div className="voice">
      {transcript && <p className="transcript">{transcript}</p>}
      <span
        className="circle"
        data-state={state === 'listening' ? 'held' : 'idle'}
        onPointerDown={down}
        onPointerUp={up}
        onPointerCancel={up}
        role="button"
        aria-label="Hold to talk"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </span>
      <span className="hint">
        {state === 'listening' ? 'Listening' : state === 'working' ? 'Working' : 'Hold to talk'}
      </span>
    </div>
  );
}

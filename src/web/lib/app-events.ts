import { feedbackClient } from './feedback-client';
import { recordFeedbackError } from './feedback-errors';
import { sessionStore } from './session';

export type AppEventHandlers = {
  open(): void;
  error(): void;
  message(event: MessageEvent<string>): void;
};

/*
 * One connection, however many listeners.
 *
 * This used to open an EventSource per call, and there are three callers today - the app's own
 * state, the payment page and onboarding - so a page could hold two sockets to the same endpoint
 * before anything else asked for one. The shell needs the same events the app already reads, so
 * the choice was a second connection or a shared one. A browser allows six connections per host
 * on HTTP/1.1 and every long-lived stream takes one of them for the life of the page, so a
 * shared connection is the only version that does not get worse with each listener.
 *
 * The retry, the epoch check and the feedback bookkeeping are unchanged: they now belong to the
 * connection rather than to each caller, which is where they always described the truth.
 */
type Shared = {
  owner: string;
  epoch: number;
  handlers: Set<AppEventHandlers>;
  source?: EventSource;
  timer?: ReturnType<typeof setTimeout>;
  delay: number;
  opened: boolean;
  stopped: boolean;
  unsubscribe(): void;
};

/* Where a connection comes from, and what it is a connection to. Both are the real thing in the
   app; a test swaps them so it can count connections without a browser or a server. */
export const appEventDeps: {
  open(account: string): EventSource;
  store: {
    getSnapshot(): { session: { user?: { id?: string } | null } | null; epoch: number };
    subscribe(listener: () => void): () => void;
    refresh(): unknown;
  };
} = {
  open: (account) => new EventSource(`/api/events?account=${encodeURIComponent(account)}`),
  store: sessionStore,
};

/* EventSource.CLOSED, spelled out so the module does not need the browser global to be present. */
const CLOSED = 2;

let shared: Shared | null = null;

function current(entry: Shared) {
  const session = appEventDeps.store.getSnapshot();
  return (
    !entry.stopped &&
    entry.handlers.size > 0 &&
    Boolean(entry.owner) &&
    session.session?.user?.id === entry.owner &&
    session.epoch === entry.epoch
  );
}

function release(entry: Shared) {
  entry.source?.close();
  feedbackClient.sources = feedbackClient.sources.filter((item) => item !== entry.source);
  entry.source = undefined;
}

function stop(entry: Shared) {
  if (entry.stopped) return;
  entry.stopped = true;
  if (entry.timer !== undefined) clearTimeout(entry.timer);
  entry.timer = undefined;
  release(entry);
  entry.unsubscribe();
  if (shared === entry) shared = null;
}

function schedule(entry: Shared) {
  if (!current(entry) || entry.timer !== undefined) return;
  entry.timer = setTimeout(() => {
    entry.timer = undefined;
    if (current(entry) && entry.source?.readyState === CLOSED) connect(entry);
  }, entry.delay);
  entry.delay = Math.min(entry.delay * 2, 30_000);
}

function connect(entry: Shared) {
  if (!current(entry)) return;
  release(entry);
  const events = appEventDeps.open(entry.owner);
  entry.source = events;
  feedbackClient.sources.push(events);
  entry.opened = false;
  const accepted = () => current(entry) && entry.source === events;
  events.onopen = () => {
    if (!accepted()) return;
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.delay = 1000;
    entry.opened = true;
    for (const handler of entry.handlers) handler.open();
  };
  events.onerror = () => {
    if (!accepted()) return;
    const closed = events.readyState === CLOSED;
    feedbackClient.streamReconnects++;
    recordFeedbackError(
      'error',
      `stream ${entry.opened ? 'closed' : 'reconnect failed'}: ${
        typeof navigator === 'undefined' || navigator.onLine ? '' : 'offline, '
      }${closed ? 'retry scheduled' : 'browser reconnecting'}`,
    );
    entry.opened = false;
    for (const handler of entry.handlers) handler.error();
    void appEventDeps.store.refresh();
    if (closed) schedule(entry);
  };
  events.onmessage = (event) => {
    if (!accepted()) return;
    feedbackClient.lastEventAt = Date.now();
    for (const handler of entry.handlers) handler.message(event);
  };
}

export function subscribeAppEvents(accountId: string | undefined, handlers: AppEventHandlers) {
  const accepted = appEventDeps.store.getSnapshot();
  const owner = accountId ?? accepted.session?.user?.id ?? '';
  const epoch = accepted.epoch;
  if (!owner) {
    // Nothing to connect to yet: a stream belongs to an account, and a caller that asks before
    // sign-in should get its events once there is one rather than never. One session listener
    // waits for the owner and then subscribes for real.
    let disposed = false;
    let attached: (() => void) | undefined;
    const waiting = appEventDeps.store.subscribe(() => {
      if (disposed || attached) return;
      if (!appEventDeps.store.getSnapshot().session?.user?.id) return;
      attached = subscribeAppEvents(accountId, handlers);
    });
    return () => {
      disposed = true;
      waiting();
      attached?.();
    };
  }
  if (!shared || shared.owner !== owner || shared.epoch !== epoch) {
    if (shared) stop(shared);
    const entry: Shared = {
      owner,
      epoch,
      handlers: new Set(),
      delay: 1000,
      opened: false,
      stopped: false,
      unsubscribe: () => {},
    };
    entry.unsubscribe = appEventDeps.store.subscribe(() => {
      if (!current(entry)) stop(entry);
    });
    shared = entry;
  }
  const entry = shared;
  entry.handlers.add(handlers);
  if (entry.handlers.size === 1) connect(entry);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    entry.handlers.delete(handlers);
    if (!entry.handlers.size) stop(entry);
  };
}

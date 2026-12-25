import assert from 'node:assert/strict';
import test from 'node:test';
import { appEventDeps, subscribeAppEvents } from '../src/web/lib/app-events.ts';

/*
 * One connection, however many listeners.
 *
 * The property is not "an EventSource is created": it is that two listeners cost one connection,
 * because a stream holds one of the browser's six connections per host for the life of the page.
 * A test that only checked a source exists would pass with the sharing removed, which is the
 * failure this file exists to catch. So every case here counts connections, and the last one
 * subscribes before sign-in, which is the other half of the change: a caller that arrives before
 * there is an owner must attach when the owner appears, not do nothing forever.
 */

type Fake = {
  url: string;
  readyState: number;
  onopen: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  closed: boolean;
  close(): void;
};

function harness() {
  const opened: Fake[] = [];
  const listeners = new Set<() => void>();
  let snapshot: { session: { user?: { id?: string } | null } | null; epoch: number } = {
    session: null,
    epoch: 1,
  };
  const deps = appEventDeps as unknown as {
    open(account: string): EventSource;
    store: {
      getSnapshot(): typeof snapshot;
      subscribe(listener: () => void): () => void;
      refresh(): unknown;
    };
  };
  const before = { open: deps.open, store: deps.store };
  deps.open = (account: string) => {
    const source: Fake = {
      url: `/api/events?account=${encodeURIComponent(account)}`,
      readyState: 0,
      onopen: null,
      onerror: null,
      onmessage: null,
      closed: false,
      close() {
        source.closed = true;
        source.readyState = 2;
      },
    };
    opened.push(source);
    return source as unknown as EventSource;
  };
  deps.store = {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: () => undefined,
  };
  return {
    opened,
    signIn(id = 'owner-1') {
      snapshot = { session: { user: { id } }, epoch: snapshot.epoch };
      for (const listener of [...listeners]) listener();
    },
    restore() {
      deps.open = before.open;
      deps.store = before.store;
      // A stopped entry is not reused: the next case starts from nothing.
      snapshot = { session: null, epoch: snapshot.epoch + 1 };
      for (const listener of [...listeners]) listener();
      listeners.clear();
    },
  };
}

const listener = () => ({ open() {}, error() {}, message() {} });

test('two listeners on one account share one connection', () => {
  const h = harness();
  try {
    h.signIn();
    const first = subscribeAppEvents(undefined, listener());
    const second = subscribeAppEvents(undefined, listener());
    assert.equal(h.opened.length, 1, 'two listeners must not open two connections');
    assert.equal(h.opened[0]!.url, '/api/events?account=owner-1');
    first();
    assert.equal(h.opened[0]!.closed, false, 'one listener leaving must not close the stream');
    second();
    assert.equal(h.opened[0]!.closed, true, 'the last listener leaving closes the stream');
  } finally {
    h.restore();
  }
});

test('every listener sees every event from the one connection', () => {
  const h = harness();
  try {
    h.signIn();
    const seen: string[] = [];
    const watching = (name: string) => ({
      open() {},
      error() {},
      message(event: MessageEvent<string>) {
        seen.push(`${name}:${event.data}`);
      },
    });
    const first = subscribeAppEvents(undefined, watching('a'));
    const second = subscribeAppEvents(undefined, watching('b'));
    h.opened[0]!.onmessage?.({ data: 'refresh' } as MessageEvent<string>);
    assert.deepEqual(seen, ['a:refresh', 'b:refresh']);
    first();
    second();
  } finally {
    h.restore();
  }
});

test('a listener that subscribes before sign-in attaches when the session arrives', () => {
  const h = harness();
  try {
    const before = subscribeAppEvents(undefined, listener());
    assert.equal(h.opened.length, 0, 'there is no account to stream yet');
    h.signIn('owner-2');
    assert.equal(h.opened.length, 1, 'the waiting listener must attach once there is an owner');
    assert.equal(h.opened[0]!.url, '/api/events?account=owner-2');
    before();
    assert.equal(h.opened[0]!.closed, true);
  } finally {
    h.restore();
  }
});

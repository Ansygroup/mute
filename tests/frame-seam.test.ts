import assert from 'node:assert/strict';
import test from 'node:test';
import { useServer, type EventsTransport } from '../src/frame/use-server.ts';

async function dom(t: test.TestContext) {
  const { JSDOM } = await import('jsdom');
  const { act, createElement } = await import('react');
  const window = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://mute.example.test/',
  });
  const globals = {
    window: window.window,
    document: window.window.document,
    HTMLElement: window.window.HTMLElement,
    Element: window.window.Element,
    Node: window.window.Node,
    Event: window.window.Event,
    CustomEvent: window.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(window.window.document.getElementById('root')!);
  t.after(async () => {
    await act(async () => root.unmount());
    window.window.close();
    for (const [key, value] of originals)
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
  });
  const flush = async () => {
    await act(async () => {});
    await act(async () => {});
  };
  return { act, createElement, document: window.window.document, root, flush };
}

const state = {
  threadId: 't1',
  messages: [],
  turns: [],
  activity: [],
  verificationRequests: [],
  configuration: {},
};

test('a dropped connection is said while it is true, and cleared when it comes back', async (t) => {
  const { act, createElement, document, root, flush } = await dom(t);
  let handlers: Parameters<EventsTransport>[0] | null = null;
  const transport: EventsTransport = (given) => {
    handlers = given;
    return () => {};
  };
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: async () => ({ ok: true, json: async () => state }),
  });
  function Probe() {
    const seam = useServer(transport);
    return createElement('p', null, seam.error ?? 'connected');
  }
  await act(async () => root.render(createElement(Probe)));
  await flush();
  const note = () => document.querySelector('p')?.textContent ?? '';
  assert.equal(note(), 'connected');

  await act(async () => handlers!.error());
  assert.match(note(), /connection to Mute dropped/);

  await act(async () => handlers!.open());
  assert.equal(note(), 'connected');
});

test('a read that comes back clears the sentence a failed one wrote', async (t) => {
  const { act, createElement, document, root, flush } = await dom(t);
  const transport: EventsTransport = () => () => {};
  let fail = true;
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: async () => {
      if (fail) throw new Error('the server did not answer');
      return { ok: true, json: async () => state };
    },
  });
  let reload: (() => void) | null = null;
  function Probe() {
    const seam = useServer(transport);
    reload = seam.reload;
    return createElement('p', null, seam.error ?? 'connected');
  }
  await act(async () => root.render(createElement(Probe)));
  await flush();
  const note = () => document.querySelector('p')?.textContent ?? '';
  assert.match(note(), /did not answer/);

  fail = false;
  await act(async () => reload!());
  await flush();
  assert.equal(note(), 'connected');
});

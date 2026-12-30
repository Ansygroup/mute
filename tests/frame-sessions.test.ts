import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

// The frame imports its CSS beside the component, which this runner cannot load. The stub makes
// the import empty; the test is about the DOM the grid builds, not the stylesheet.
register(new URL('./css-stub-loader.mjs', import.meta.url));

const { SeamContext } = await import('../src/frame/use-server.ts');
const { Sessions } = await import('../src/frame/sessions.tsx');

async function dom(t: test.TestContext) {
  const { JSDOM } = await import('jsdom');
  const { act, createElement } = await import('react');
  const window = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://mute.example.test/',
  });
  // jsdom reports the page as hidden, and the panel skips its read when it is: without this the
  // test would pass over nothing.
  Object.defineProperty(window.window.document, 'hidden', { configurable: true, get: () => false });
  Object.defineProperty(window.window.document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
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
    // Unmount outside act: React's own unmount work is enough here, and act's event-time path
    // throws in jsdom on this React version. The unmount is what clears the panel's poll timer,
    // so it has to actually run or the runner never exits.
    try {
      root.unmount();
    } catch {
      // The assertions have already run.
    }
    await act(async () => {});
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

const seam = {
  state: null,
  error: null,
  stale: false,
  attached: [],
  attachScreen: async () => ({ artifactId: 'a1', name: 'screen.png' }),
  streams: {},
  send: async () => {},
  stop: async () => {},
  answerApproval: async () => {},
  choose: async () => {},
  reload: () => {},
};

function stubRead(sessions: unknown[]) {
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: async (url: string) => {
      if (String(url).startsWith('/api/browser/sessions'))
        return {
          ok: true,
          json: async () => ({ sessions, machine: { name: 'mute-browser', kind: 'container' } }),
        };
      return { ok: false, json: async () => ({}) };
    },
  });
}

async function render(t: test.TestContext, sessions: unknown[]) {
  const page = await dom(t);
  stubRead(sessions);
  await page.act(async () =>
    page.root.render(
      page.createElement(SeamContext.Provider, { value: seam }, page.createElement(Sessions, {})),
    ),
  );
  await page.flush();
  return page;
}

test('two sessions draw two panels, in the read order, each with its own number and title', async (t) => {
  const { document } = await render(t, [
    { browserId: 'b1', title: 'Book a table', status: 'running' },
    { browserId: 'b2', title: 'Check the invoice', status: 'waiting' },
  ]);
  const panels = [...document.querySelectorAll('.live-session')];
  assert.equal(panels.length, 2);
  assert.deepEqual(
    panels.map((panel) => [
      panel.querySelector('.live-session-number')?.textContent,
      panel.querySelector('.live-session-title')?.textContent,
    ]),
    [
      ['1', 'Book a table'],
      ['2', 'Check the invoice'],
    ],
  );
});

test('a panel with no pointer says so, and draws no marker', async (t) => {
  const { document } = await render(t, [
    { browserId: 'b1', title: 'Book a table', status: 'running' },
  ]);
  assert.equal(document.querySelectorAll('.live-session-pointer').length, 1);
  assert.match(document.body.textContent ?? '', /No pointer yet\./);
  assert.equal(document.querySelectorAll('.frame-cursor:not([hidden])').length, 0);
});

test('a session with no title says untitled rather than being given one', async (t) => {
  const { document } = await render(t, [{ browserId: 'b1', title: '  ', status: 'running' }]);
  assert.equal(document.querySelector('.live-session-title')?.textContent, 'Untitled work');
});

test('one session is one panel alone, and none is an empty region', async (t) => {
  const single = await render(t, [{ browserId: 'b1', title: 'Book a table', status: 'running' }]);
  assert.equal(single.document.querySelectorAll('.live-session').length, 1);
  assert.equal(single.document.querySelector('.live-sessions')?.getAttribute('data-alone'), 'true');

  const none = await render(t, []);
  assert.equal(none.document.querySelectorAll('.live-session').length, 0);
  assert.equal(none.document.querySelector('.live')?.getAttribute('data-empty'), 'true');
});

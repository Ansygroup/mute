import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

/**
 * The shell itself, mounted: fire the stream the way the server does, and the app shows Settings.
 *
 * The page imports stylesheets, which node cannot load, so this file answers `.css` with an empty
 * module. The browser's `EventSource` is played by a fake, because what is under test is what the
 * shell does with the event.
 */
registerHooks({
  resolve(specifier, context, next) {
    if (/\.css$/.test(specifier))
      return { url: 'data:text/javascript,export default {}', shortCircuit: true };
    try {
      return next(specifier, context);
    } catch (error) {
      // Presentation only: the icons and charts the shell draws are not what this test is about, and
      // their packages are not installed here. Anything relative has to resolve for real.
      if (/^[./]/.test(specifier)) throw error;
      // Icons are presentation, and `lucide-react` is the only package this test needs to stub.
      if (specifier === 'lucide-react')
        return { url: 'data:text/javascript,export default {}', shortCircuit: true };
      throw error;
    }
  },
});

class FakeSource {
  static instances: FakeSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

async function dom(t: test.TestContext) {
  const { JSDOM } = await import('jsdom');
  const window = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'http://127.0.0.1:7777/',
  });
  window.window.HTMLElement.prototype.scrollIntoView = () => {};
  window.window.HTMLElement.prototype.scrollTo = () => {};
  Object.defineProperty(window.window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  Object.defineProperty(window.window, 'ResizeObserver', {
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  Object.defineProperty(window.window, 'EventSource', { value: FakeSource, configurable: true });
  const globals = {
    window: window.window,
    document: window.window.document,
    navigator: window.window.navigator,
    location: window.window.location,
    history: window.window.history,
    HTMLElement: window.window.HTMLElement,
    Element: window.window.Element,
    Node: window.window.Node,
    Event: window.window.Event,
    CustomEvent: window.window.CustomEvent,
    EventSource: FakeSource,
    getComputedStyle: window.window.getComputedStyle.bind(window.window),
    NodeFilter: window.window.NodeFilter,
    DOMRect: window.window.DOMRect,
    requestAnimationFrame: (run: (at: number) => void) =>
      setTimeout(() => run(Date.now()), 16) as unknown as number,
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => {
    window.window.close();
    for (const [key, value] of originals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  return window.window;
}

test('the mounted shell shows Settings when the server says Mute asked for it', async (t) => {
  FakeSource.instances = [];
  const window = await dom(t);
  const { act, createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { App } = await import('../src/web/app.tsx');
  const sessionState = {
    loading: false,
    session: {
      user: { id: 'u1' },
      settings: { onboardingCompleted: true, theme: 'system', usageData: false, traces: false },
      capabilities: { traces: false, developer: false },
    },
    update: () => {},
    refresh: async () => {},
    locked: false,
  };
  const root = createRoot(window.document.getElementById('root')!);
  await act(async () => root.render(createElement(App, { sessionState } as never)));
  const source = FakeSource.instances.find((item) => item.url === '/api/computer-use/self-open');
  assert.ok(source, 'the mounted shell has to listen on the door');
  assert.notEqual(window.location.pathname, '/settings', 'nothing happens until the ask arrives');
  await act(async () => source.onmessage?.({ data: '{"section":"general"}' }));
  assert.equal(window.location.pathname, '/settings');
  await act(async () => root.unmount());
});

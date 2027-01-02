import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ReactElement } from 'react';

/*
 * A blank page and a thrown page look the same from the outside, and that is how a `.trim()` on
 * missing page data survived a day: React's concurrent root swallowed the TypeError with no console
 * entry, no `window.onerror`, and no unhandled rejection, so nothing was written anywhere. A test
 * that asserts "the page is empty" passes for both a crash and an empty render. This one asserts the
 * boundary drew the error, named the component, and sent both to the shell - so removing the
 * boundary turns it red instead of green.
 */

function Broken(): ReactElement {
  const page: { title?: string } = {};
  return createElement('span', null, (page.title as string).trim());
}

test('a throw inside the tree is drawn with its message and component, and reported to the shell', async (t) => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mute.fixture.invalid' });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event'] as const;
  const originals = names.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, value });
  define('window', dom.window);
  define('document', dom.window.document);
  define('navigator', dom.window.navigator);
  define('HTMLElement', dom.window.HTMLElement);
  define('Node', dom.window.Node);
  define('Event', dom.window.Event);
  define('IS_REACT_ACT_ENVIRONMENT', true);
  t.after(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    dom.window.close();
  });

  const reported: { message: string; component?: string | null; stack?: string }[] = [];
  (dom.window as unknown as { muteDesktop: unknown }).muteDesktop = {
    reportError: async (detail: { message: string }) => {
      reported.push(detail);
    },
  };

  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { AppBoundary, thrownComponent } = await import('../src/web/components/app-boundary');

  const container = dom.window.document.getElementById('root') as HTMLElement;
  const root = createRoot(container);
  const consoleError = console.error;
  console.error = () => {};
  try {
    await act(async () => {
      root.render(createElement(AppBoundary, { ownerId: null, children: createElement(Broken) }));
    });
  } finally {
    console.error = consoleError;
  }
  assert.match(String(container.textContent), /could not be drawn/);
  assert.match(String(container.textContent), /Broken/);
  // The engine's wording differs - V8 says `reading 'trim'`, JavaScriptCore says
  // `evaluating '{}.title.trim'` - so the assertion accepts either, and still names the call.
  assert.match(String(container.textContent), /(reading 'trim'|title\.trim)/);
  assert.equal(reported.length, 1);
  assert.match(reported[0].message, /(reading 'trim'|title\.trim)/);
  assert.equal(reported[0].component, 'Broken');
  await act(async () => root.unmount());

  // The name comes from the first frame React names, not from the boundary that caught it.
  assert.equal(thrownComponent('\n    at Broken\n    at AppBoundary\n    at AppRoot'), 'Broken');
  assert.equal(thrownComponent('    at AccountSettings (http://x/app.js:1:2)'), 'AccountSettings');
  assert.equal(thrownComponent(null), null);
  assert.equal(thrownComponent(''), null);
});

// The control for the test above. Every assertion there is about a page that throws, so a boundary
// that drew its panel for a healthy page would satisfy all of them; this is the case that says the
// panel is conditional rather than constant. It asserts on the panel's own words rather than on the
// container being non-empty, because a healthy render and a boundary panel are both non-empty.
function Healthy(): ReactElement {
  return createElement('span', null, 'a healthy panel');
}

test('a healthy render draws its own content and reports nothing', async (t) => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://mute.fixture.invalid' });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event'] as const;
  const originals = names.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, value });
  define('window', dom.window);
  define('document', dom.window.document);
  define('navigator', dom.window.navigator);
  define('HTMLElement', dom.window.HTMLElement);
  define('Node', dom.window.Node);
  define('Event', dom.window.Event);
  define('IS_REACT_ACT_ENVIRONMENT', true);
  t.after(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    dom.window.close();
  });

  const reported: { message: string; component?: string | null }[] = [];
  (dom.window as unknown as { muteDesktop: unknown }).muteDesktop = {
    reportError: async (detail: { message: string }) => {
      reported.push(detail);
    },
  };

  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { AppBoundary } = await import('../src/web/components/app-boundary');

  const container = dom.window.document.getElementById('root') as HTMLElement;
  const root = createRoot(container);
  const consoleError = console.error;
  console.error = () => {};
  try {
    await act(async () => {
      root.render(createElement(AppBoundary, { ownerId: null, children: createElement(Healthy) }));
    });
  } finally {
    console.error = consoleError;
  }
  assert.equal(String(container.textContent), 'a healthy panel');
  assert.doesNotMatch(String(container.textContent), /could not be drawn/);
  assert.equal(reported.length, 0);
  await act(async () => root.unmount());
});

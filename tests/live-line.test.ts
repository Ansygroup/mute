import assert from 'node:assert/strict';
import test from 'node:test';

// The live line says what is happening, once. It used to swap a phrase every 2.5 seconds - forty of
// them, shuffled per mount - which is the screen performing work rather than reporting it. These
// cases hold the line still: one word when there is nothing to describe, and the described thing
// when there is.
//
// The DOM is real (jsdom) because the claim is about what the line renders, not about a helper.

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
  return { act, createElement, document: window.window.document, root };
}

const activity = (over: Record<string, unknown>) =>
  ({
    turnId: 'turn-1',
    since: '2026-12-24T20:00:00.000Z',
    quietSince: '2026-12-24T20:00:00.000Z',
    doing: 'model',
    ...over,
  }) as never;

test('with nothing to describe the line says one word, and does not rotate it', async (t) => {
  const page = await dom(t);
  const { LiveLine } = await import('../src/web/components/live-line.tsx');
  await page.act(async () =>
    page.root.render(page.createElement(LiveLine, { item: activity({}), quiet: false })),
  );
  await page.act(async () => {});
  const line = page.document.querySelector('.live-line-current');
  assert.equal(line?.textContent, 'Working…');
  // The old line rendered the accessible word and then a visible phrase beside it, so anything but
  // this exact string means a second phrase is back on the screen.
  assert.equal(line?.querySelectorAll('span[aria-hidden="true"]').length, 0);
});

test('a described step is the line, and it is the step alone', async (t) => {
  const page = await dom(t);
  const { LiveLine } = await import('../src/web/components/live-line.tsx');
  await page.act(async () =>
    page.root.render(
      page.createElement(LiveLine, {
        item: activity({ step: 'Comparing the four menus' }),
        quiet: false,
      }),
    ),
  );
  await page.act(async () => {});
  assert.equal(
    page.document.querySelector('.live-line-current')?.textContent,
    'Comparing the four menus',
  );
});

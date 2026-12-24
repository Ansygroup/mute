import assert from 'node:assert/strict';
import test from 'node:test';

// The ledger grows while a turn runs, so most of its rows arrive after the first render. Each row
// has to run its own enter: one flag for the whole list would leave every later row born open and
// motionless, which is a still list pretending to be a live one. These cases pin the marking that
// makes the difference - the rows present at the start are the baseline, and a row added later is
// the one that is marked new.
//
// The DOM is real (jsdom) because the claim is about what the list renders, not about a helper.

async function dom(t: test.TestContext) {
  const { JSDOM } = await import('jsdom');
  const { act, createElement } = await import('react');
  const window = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://mute.example.test/',
  });
  const globals = {
    window: window.window,
    document: window.window.document,
    // A row waits one frame before it opens, so the window needs a frame. It is synchronous here
    // on purpose: these cases pin the arrival marking, not the timing of the animation, and a real
    // timer would let the state update land outside act and warn on every run.
    requestAnimationFrame: (callback: (time: number) => void) => {
      callback(0);
      return 0;
    },
    cancelAnimationFrame: () => {},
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
      // Inside act: an unmount schedules an update, and React warns when it lands outside one.
      await act(async () => {
        root.unmount();
      });
    } catch {
      // The assertions have already run.
    }
    window.window.close();
    for (const [key, value] of originals)
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
  });
  return { act, createElement, document: window.window.document, root };
}

const entry = (id: string, at: string) => ({ id, summary: `Step ${id}`, app: 'Lufthansa', at });

const activity = (recent: unknown[]) =>
  ({
    turnId: 'turn-1',
    since: '2026-12-24T20:00:00.000Z',
    quietSince: '2026-12-24T20:00:00.000Z',
    doing: 'model',
    recent,
  }) as never;

test('a row that arrives mid-turn is marked new, and the rows already there are not', async (t) => {
  const page = await dom(t);
  const { StepList } = await import('../src/web/components/step-list.tsx');
  const render = async (recent: unknown[]) =>
    page.act(async () =>
      page.root.render(page.createElement(StepList, { activity: activity(recent) })),
    );

  await render([entry('a', '2026-12-24T20:00:02.000Z')]);
  assert.equal(page.document.querySelectorAll('.t-row').length, 1);
  assert.equal(
    page.document.querySelectorAll('.t-row[data-new]').length,
    0,
    'the row that was there at the start is the baseline, not an arrival',
  );

  // Newest first, the order the server returns: b happened after a.
  await render([entry('b', '2026-12-24T20:00:05.000Z'), entry('a', '2026-12-24T20:00:02.000Z')]);
  const rows = [...page.document.querySelectorAll('.t-row')];
  assert.equal(rows.length, 2);
  assert.equal(
    rows[0]?.hasAttribute('data-new'),
    false,
    'the row that was already there stays quiet',
  );
  assert.equal(rows[1]?.hasAttribute('data-new'), true, 'the row that just arrived is marked new');
  assert.match(rows[1]?.textContent ?? '', /Step b/);
});

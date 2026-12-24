import assert from 'node:assert/strict';
import test from 'node:test';

// The step ledger's clock. Two claims: the running row counts from when that step started rather
// than from the start of the turn, and its mark is not a spinner - one clock, one way of saying it.
// The DOM is real (jsdom), because both claims are about what the row renders.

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
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      window.window.setTimeout(() => callback(Date.now()), 0),
    cancelAnimationFrame: (handle: number) => window.window.clearTimeout(handle),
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
      if (value)
        Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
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

test('the running row counts from when that step started, not from the start of the turn', async (t) => {
  const page = await dom(t);
  const { StepList } = await import('../src/web/components/step-list.tsx');
  // The turn began ten minutes ago; this step began thirty seconds ago.
  const now = Date.now();
  const turnStart = new Date(now - 10 * 60_000).toISOString();
  const stepStart = new Date(now - 30_000).toISOString();
  await page.act(async () =>
    page.root.render(
      page.createElement(StepList, {
        activity: activity({
          step: 'Comparing the four menus',
          since: turnStart,
          quietSince: stepStart,
        }),
      }),
    ),
  );
  await page.act(async () => {});
  const rows = [...page.document.querySelectorAll('.step-row')];
  const running = rows.at(-1);
  assert.ok(running, 'no running row');
  assert.equal(running.querySelector('.step-time')?.textContent, '30s');
});

test('the running row carries a circle, not a spinner', async (t) => {
  const page = await dom(t);
  const { StepList } = await import('../src/web/components/step-list.tsx');
  const { Circle, LoaderCircle } = await import('../src/web/components/icons.tsx');
  // One root for all three renders: a second jsdom in the same test is what got this killed.
  const shapeOf = async (element: unknown) => {
    await page.act(async () => page.root.render(element as never));
    await page.act(async () => {});
    return page.document.querySelector('path')?.getAttribute('d') ?? null;
  };
  const circle = await shapeOf(page.createElement(Circle, {}));
  const spinner = await shapeOf(page.createElement(LoaderCircle, {}));
  assert.ok(circle && spinner && circle !== spinner, 'the two icons draw the same path');
  await page.act(async () =>
    page.root.render(
      page.createElement(StepList, { activity: activity({ step: 'Reading the page' }) }),
    ),
  );
  await page.act(async () => {});
  const mark = page.document.querySelector('.step-mark-live');
  assert.ok(mark, 'the running row has no mark');
  assert.equal(mark.querySelector('path')?.getAttribute('d'), circle);
});

test('a finished row shows the time between it and the step before it', async (t) => {
  const page = await dom(t);
  const { StepList } = await import('../src/web/components/step-list.tsx');
  await page.act(async () =>
    page.root.render(
      page.createElement(StepList, {
        activity: activity({
          doing: 'tool',
          step: 'Reading the receipt',
          quietSince: new Date().toISOString(),
          recent: [
            { id: 'c', summary: 'Read the invoice', app: null, at: '2026-12-24T20:00:40.000Z' },
            { id: 'b', summary: 'Opened the portal', app: null, at: '2026-12-24T20:00:12.000Z' },
            { id: 'a', summary: 'Found the tab', app: null, at: '2026-12-24T20:00:00.000Z' },
          ],
        }),
      }),
    ),
  );
  await page.act(async () => {});
  const rows = [...page.document.querySelectorAll('.step-row')];
  const times = rows.map((row) => row.querySelector('.step-time')?.textContent ?? null);
  // Oldest first. The first row measures from the turn's own start, which is this fixture's zero, so
  // it shows <1s rather than nothing: there is a recorded time behind it.
  assert.deepEqual(times.slice(0, 3), ['<1s', '12s', '28s']);
});

test('a step with no recorded time shows no duration rather than a zero', async (t) => {
  const page = await dom(t);
  const { StepList } = await import('../src/web/components/step-list.tsx');
  await page.act(async () =>
    page.root.render(
      page.createElement(StepList, {
        activity: activity({
          doing: 'queued',
          recent: [{ id: 'a', summary: 'No time recorded', app: null }],
        }),
      }),
    ),
  );
  await page.act(async () => {});
  const finished = page.document.querySelector('.step-row .step-time');
  assert.equal(finished, null);
});

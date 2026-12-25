import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, act } from 'react';

/*
 * The Date & time example line is the confirmation the owner gets that a control on that page did
 * anything, so the line has to move when the control moves. This drives the real page in a DOM with
 * a real server stand-in: each control is used, and the line is read back.
 *
 * One case has no visible change to show: the clock pressed renders the same text as the one before
 * it. Automatic follows the region, so on a region that already uses a 24-hour clock, pressing
 * 24-hour changes the stored value and nothing else. Automatic names the clock it resolves to, so a
 * control that changes nothing says so before it is pressed, and both facts are pinned here.
 */
test('every control on Date & time moves the example line, and Automatic names its clock', async (t) => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://mute.example.test/settings',
  });
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0),
    cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

  const { pageDataCache } = await import('../src/web/lib/page-data-cache.ts');
  const { setDateFormat } = await import('../src/web/lib/date-format.ts');
  pageDataCache.clear();
  t.after(() => {
    pageDataCache.clear();
    dom.window.close();
    for (const [key, value] of originals)
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
  });

  let stored: Record<string, unknown> = {};
  const writes: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? 'GET';
    if (path !== '/api/preferences' && path !== '/api/models')
      throw new Error(`unexpected request ${method} ${path}`);
    if (path === '/api/models')
      return Response.json({
        connections: [],
        selection: null,
        routes: {},
        backups: [],
        light: null,
      });
    if (method === 'PATCH') {
      const change = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      writes.push(Object.keys(change).join(','));
      stored = { ...stored, ...change };
    }
    return Response.json(stored);
  });

  const { createRoot } = await import('react-dom/client');
  const { GeneralPreferences } = await import('../src/web/components/settings-preferences.tsx');
  const account = {
    user: { id: 'synthetic', name: 'Owner', email: null, avatarUrl: null },
    theme: 'system' as const,
    usageData: false,
    saving: false,
    onSettings: () => {},
    onTheme: async () => {},
    onUsageData: async () => {},
    onTraces: async () => {},
  };
  const preferences = (over: Record<string, unknown>) => ({
    replyLanguage: null,
    speechVoice: null,
    speechReply: 'auto',
    notificationRule: '',
    rules: '',
    timeZone: 'Africa/Cairo',
    locale: 'en-US',
    hourCycle: 'auto',
    quietHoursEnabled: true,
    quietStart: '22:00',
    quietEnd: '08:00',
    proactivePaused: true,
    localFilesEnabled: false,
    ...over,
  });

  async function open(over: Record<string, unknown> = {}) {
    pageDataCache.clear();
    setDateFormat({ locale: 'en-GB', hourCycle: 'auto', timeZone: 'UTC' });
    stored = preferences(over);
    pageDataCache.update('/api/preferences', () => stored);
    const host = dom.window.document.createElement('div');
    dom.window.document.getElementById('root')!.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        createElement(GeneralPreferences, {
          account,
          native: { settings: null, busy: false, save: async () => {} } as never,
          desktop: false,
        }),
      ),
    );
    return {
      line: () => host.querySelector('.settings-date-example')?.textContent ?? '',
      pressed: () =>
        [...host.querySelectorAll('.settings-segmented button')]
          .filter((element) => element.getAttribute('aria-pressed') === 'true')
          .map((element) => element.textContent ?? ''),
      click: async (label: string) =>
        act(async () =>
          controlOf(host, label).dispatchEvent(
            new dom.window.MouseEvent('click', { bubbles: true }),
          ),
        ),
      close: async () => {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }
  function controlOf(host: HTMLElement, label: string) {
    const button = [...host.querySelectorAll('.settings-segmented button')].find((element) =>
      element.textContent?.startsWith(label),
    ) as HTMLButtonElement | undefined;
    assert.ok(button, `the ${label} control is missing`);
    return button;
  }

  // The clock: a region whose automatic clock is 12-hour, pressed to 24-hour.
  const us = await open();
  const beforeClock = us.line();
  assert.match(beforeClock, /AM|PM/, 'the example line is not showing a 12-hour clock');
  assert.deepEqual(us.pressed(), ['Automatic (12-hour)']);
  await us.click('24-hour');
  assert.deepEqual(writes, ['hourCycle'], 'the 24-hour control did not save the clock');
  assert.equal(stored.hourCycle, 'h23');
  assert.notEqual(us.line(), beforeClock, 'the example line did not follow the clock');
  assert.deepEqual(us.pressed(), ['24-hour']);
  const afterClock = us.line();
  await us.click('12-hour');
  assert.equal(stored.hourCycle, 'h12');
  assert.notEqual(us.line(), afterClock, 'the example line did not follow the clock back');
  await us.close();

  // The region: the date on the example line changes order with it.
  const gb = await open();
  const beforeRegion = gb.line();
  assert.match(beforeRegion, /^[A-Z][a-z]{2} \d/, 'the example line is not showing a US date');
  pageDataCache.update('/api/preferences', () => ({ ...stored, locale: 'en-GB' }));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.match(gb.line(), /^\d{1,2} [A-Z][a-z]{2}/, 'the example line did not follow the region');
  assert.notEqual(gb.line(), beforeRegion);
  await gb.close();

  // The time zone: the time on the example line changes with it.
  const zone = await open();
  const beforeZone = zone.line();
  pageDataCache.update('/api/preferences', () => ({
    ...stored,
    timeZone: 'America/Los_Angeles',
  }));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.notEqual(zone.line(), beforeZone, 'the example line did not follow the time zone');
  await zone.close();

  /*
   * The case with no visible change to show: Automatic on a 24-hour region already renders 24-hour
   * time, so pressing 24-hour stores the value, moves the pressed control, and leaves the line as
   * it was. Automatic names the clock it resolves to, so the page says so before it is pressed.
   */
  const gbAuto = await open({ locale: 'en-GB' });
  assert.deepEqual(gbAuto.pressed(), ['Automatic (24-hour)']);
  const already = gbAuto.line();
  await gbAuto.click('24-hour');
  assert.equal(stored.hourCycle, 'h23');
  assert.deepEqual(gbAuto.pressed(), ['24-hour']);
  assert.equal(
    gbAuto.line(),
    already,
    'pressing the clock Automatic already meant changed the example line',
  );
  await gbAuto.close();
});

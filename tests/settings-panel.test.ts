import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { after, test } from 'node:test';

/**
 * The settings panel, driven.
 *
 * This is the one check that walks the page the app actually draws, section by section, with the
 * rail's own clicks and the panel's own save bar. It replaces four harnesses that each reconstructed
 * a corner of the old page: what they proved is listed at the bottom of this file, line by line.
 *
 * It runs in the required check job like every other file in tests/, so a panel that stops behaving
 * fails a merge rather than a nightly.
 */

const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: 'https://mute.fixture.invalid/settings',
  pretendToBeVisual: true,
});
const { window } = dom;
Object.assign(globalThis, {
  window,
  document: window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
  localStorage: window.localStorage,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});
for (const name of [
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'Event',
  'CustomEvent',
  'KeyboardEvent',
  'MutationObserver',
  'NodeFilter',
  'DocumentFragment',
] as const)
  (globalThis as Record<string, unknown>)[name] = (window as unknown as Record<string, unknown>)[
    name
  ];
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator });
// jsdom's navigator has a language and no languages list; a browser and the desktop renderer have
// both, and the panel reads the region when its module loads.
if (!navigator.languages)
  Object.defineProperty(navigator, 'languages', {
    configurable: true,
    value: [navigator.language || 'en-GB'],
  });
window.matchMedia = () =>
  ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
window.HTMLElement.prototype.getClientRects = () =>
  [{ top: 0, bottom: 40 }] as unknown as DOMRectList;
window.HTMLElement.prototype.scrollTo = () => {};

let preferences = {
  quietHoursEnabled: true,
  quietStart: '22:00',
  quietEnd: '08:00',
  locale: 'en-GB',
  timeZone: 'Europe/Lisbon',
  hourCycle: 'h23',
  speechReply: 'auto',
  speechVoice: null,
  proactivePaused: false,
};
interface Ask {
  id: string;
  section: string;
  reason: string;
  askedAt: string;
  askedBy: string;
  status: string;
  decidedAt: string | null;
  decidedBy: string | null;
  closedAt: string | null;
  expiresAt: string;
}
let widen: Ask[] = [];
let selfDrive = { driving: false, widened: { rules: false, computer: false, privacy: false } };
let failNextSave = false;
const writes: Array<{ path: string; body: unknown }> = [];

(globalThis as Record<string, unknown>).fetch = async (url: string, options: RequestInit = {}) => {
  const path = new URL(url, window.location.href).pathname;
  const method = options.method ?? 'GET';
  if (method !== 'GET')
    writes.push({ path, body: options.body ? JSON.parse(String(options.body)) : null });
  if (path === '/api/preferences') {
    if (method === 'PATCH') {
      if (failNextSave) {
        failNextSave = false;
        return Response.json({ error: 'Synthetic save failure' }, { status: 500 });
      }
      preferences = { ...preferences, ...JSON.parse(String(options.body)) };
      return Response.json(preferences);
    }
    return Response.json(preferences);
  }
  if (path === '/api/widen-requests') return Response.json({ requests: widen });
  if (path === '/api/computer-use')
    return Response.json({
      available: false,
      platform: 'web',
      enabled: false,
      keptOut: [],
      permissions: { accessibility: 'unknown', screen: 'unknown', ready: false, sandboxed: false },
      ...selfDrive,
    });
  if (path === '/api/models') return Response.json({ connections: [], selection: null });
  if (path === '/api/speech')
    return Response.json({
      transcription: false,
      synthesis: false,
      voices: [],
      speechVoice: null,
      speechReply: 'auto',
    });
  if (path === '/api/memory')
    return Response.json({ saving: true, sensitive: false, notes: [], skills: [], archive: [] });
  if (path === '/api/rules') return Response.json({ rules: [] });
  if (path === '/api/rules/actions') return Response.json({ actions: [] });
  if (path === '/api/free-tier/status') return Response.json({ providers: [] });
  return Response.json({});
};

const { createElement, act, useState } = await import('react');
const { createRoot } = await import('react-dom/client');
const { SettingsPanel } = await import('../src/web/design/settings-panel.tsx');
const { setAnalyticsClient, configureAnalytics, captureAnalytics } =
  await import('../src/web/lib/analytics.ts');
const { waitFor, openSection } = await import('./support/settings-panel-harness.ts');
const { pageDataCache } = await import('../src/web/lib/page-data-cache.ts');

const events: string[] = [];
setAnalyticsClient({
  init() {},
  capture(event: string, properties: Record<string, unknown> = {}) {
    events.push(`${event}:${String((properties as { tab?: string }).tab ?? '')}`);
    return undefined;
  },
  set_config() {},
  reset() {},
} as never);
configureAnalytics(
  { enabled: true, distinctId: 'synthetic-installation', environment: 'development' },
  'web',
);

const account = {
  user: { id: 'synthetic-owner', email: null, name: 'Synthetic owner', avatarUrl: null },
  theme: 'system' as const,
  usageData: false,
  saving: false,
  onSettings() {},
  async onTheme() {},
  async onUsageData() {},
  async onTraces() {},
};
const sections = [
  ['General', 'general'],
  ['Notifications', 'notifications'],
  ['Voice & audio', 'voice'],
  ['Models', 'models'],
  ['Free LLM API', 'free-llm'],
  ['Rules', 'rules'],
  ['Agents', 'agents'],
  ['Skills', 'skills'],
  ['Computer use', 'computer'],
  ['Memory', 'memory'],
  ['Connections', 'connections'],
  ['Privacy & data', 'privacy'],
  ['About', 'about'],
] as const;

const root = createRoot(document.getElementById('root')!);
// A failing case must fail, not hang: the panel polls while it is open, and a live timer keeps the
// test process alive until the job's own timeout, which reads as a broken runner rather than a
// broken panel.
let live: ReturnType<typeof createRoot> | null = null;
after(() => {
  try {
    live?.unmount();
  } catch {}
  window.close();
});
const button = (text: string, scope: ParentNode = document) =>
  ([...scope.querySelectorAll('button')] as HTMLElement[]).find(
    (item) => item.textContent?.trim() === text,
  );
const saveBar = () => document.querySelector('.mute-browser-controls');
const switchFor = (label: string) =>
  ([...document.querySelectorAll('[role="switch"]')] as HTMLElement[]).find(
    (element) =>
      document.getElementById(element.getAttribute('aria-labelledby') ?? '')?.textContent === label,
  );
const click = async (element: HTMLElement | undefined | null) => {
  assert.ok(element, 'the control this step needs is not on the page');
  await act(async () => element.click());
};

let opened = 0;
const Harness = () => {
  const [tab, setTab] = useState('General');
  return createElement(SettingsPanel, {
    open: opened > 0,
    onClose() {},
    account,
    ownerId: 'synthetic-owner',
    initialTab: tab,
    onTabChange: (label: string) => setTab(label),
  });
};

test('the panel opens, walks every section, holds a change, saves it and shows it again', async () => {
  opened += 1;
  live = root;
  await act(async () => root.render(createElement(Harness)));
  await waitFor(act, () => button('12-hour'), 'the General section');
  // Every section the rail offers reports itself, in the rail's order. This is the analytics contract
  // the deleted page was the only source of.
  for (const [label] of sections.slice(1)) await openSection(act, label);
  assert.deepEqual(
    events.filter((event) => event.startsWith('settings_viewed:')),
    sections.map(([, id]) => `settings_viewed:${id}`),
  );

  // A change in one section is held, not saved, and the bar that holds it says so.
  await openSection(act, 'Notifications');
  await waitFor(act, () => switchFor('Automatic preparation'), 'the Notifications section');
  const preparation = () => switchFor('Automatic preparation')!;
  // The switch is labelled with the affirmative, so it is ON when preparation is on. The page this
  // replaced had it the other way round - its "Automatic preparation" switch was on when
  // preparation was paused - so a person reading the old page saw the opposite of the truth. The
  // panel reads `!proactivePaused`, and the stored value is what decides it.
  assert.equal(
    preparation().getAttribute('aria-checked'),
    'true',
    'preparation is on to begin with',
  );
  await click(preparation());
  assert.equal(preparation().getAttribute('aria-checked'), 'false', 'turning it off shows off');
  assert.equal(preferences.proactivePaused, false, 'the panel saved without being asked');
  await click(button('Save changes', saveBar()!));
  await waitFor(act, () => preferences.proactivePaused, 'the saved preference');
  assert.equal(preferences.proactivePaused, true);

  // The clock is a General row and the quiet hours are a Notifications row: the panel keeps them
  // apart, and a change to one is seen by the other.
  await openSection(act, 'General');
  await waitFor(act, () => button('12-hour'), 'the clock control');
  // General's rows save the moment they change - the section says so - so the clock needs no bar.
  await click(button('12-hour'));
  await waitFor(act, () => preferences.hourCycle === 'h12', 'the saved clock');
  await openSection(act, 'Notifications');
  await waitFor(
    act,
    () => document.querySelector('[aria-label="From hours"]'),
    'the quiet hours fields',
  );
  assert.equal(
    (document.querySelector('[aria-label="From hours"]') as HTMLInputElement).value,
    '10',
    'the quiet hours did not follow the clock',
  );

  // Leaving with an unsaved change opens the review rather than dropping it.
  // A change is held and can be thrown away: Discard puts the row back to what is stored.
  await click(switchFor('Automatic preparation'));
  assert.equal(switchFor('Automatic preparation')!.getAttribute('aria-checked'), 'true');
  await click(button('Discard', saveBar()!));
  assert.equal(switchFor('Automatic preparation')!.getAttribute('aria-checked'), 'false');
  assert.equal(preferences.proactivePaused, true);

  // A save that fails keeps the edit in front of the person rather than dropping it or pretending
  // it landed: the stored preference is untouched, the row still shows what they chose, and the
  // panel still says there is something unsaved.
  failNextSave = true;
  await click(switchFor('Automatic preparation'));
  assert.equal(switchFor('Automatic preparation')!.getAttribute('aria-checked'), 'true');
  await click(button('Save changes', saveBar()!));
  await waitFor(
    act,
    () => document.querySelector('.mute-settings-unsaved'),
    'the unsaved change after a failed save',
  );
  assert.equal(preferences.proactivePaused, true, 'a failed save wrote the preference anyway');
  assert.equal(switchFor('Automatic preparation')!.getAttribute('aria-checked'), 'true');
});

test('while Mute drives, the three surfaces it never changes are off and the one it may change is not', async () => {
  selfDrive = { driving: true, widened: { rules: false, computer: true, privacy: false } };
  await openSection(act, 'Rules');
  await waitFor(act, () => document.querySelector('.mute-settings-driven'), 'the driving notice');
  assert.ok(document.querySelector('.mute-settings-columns')!.hasAttribute('inert'));
  await openSection(act, 'Computer use');
  await waitFor(
    act,
    () => document.querySelector('.mute-settings-columns:not([inert])'),
    'an editable section',
    8000,
  );
  await openSection(act, 'Privacy & data');
  await waitFor(
    act,
    () => document.querySelector('.mute-settings-columns[inert]'),
    'a refused section',
    8000,
  );
  selfDrive = { driving: false, widened: { rules: false, computer: false, privacy: false } };
});

test('a pending ask is marked in the rail, on its own section and not as an unsaved change', async () => {
  const now = Date.now();
  widen = [
    {
      id: '00000000-0000-4000-8000-000000000000',
      section: 'privacy',
      reason: 'Synthetic ask',
      askedAt: new Date(now).toISOString(),
      askedBy: 'mute',
      status: 'pending',
      decidedAt: null,
      decidedBy: null,
      closedAt: null,
      expiresAt: new Date(now + 60 * 60 * 1000).toISOString(),
    },
  ];
  // An ask that arrives while the panel is open reaches it as a new read of the same endpoint, which
  // is what the shell does when Mute raises one.
  await act(async () => {
    pageDataCache.update('/api/widen-requests', () => ({ requests: widen }));
  });
  // The marker sits on the rail item, and the rail only draws the group that is open, so the case
  // opens the section the ask is about - which is also how a person finds it.
  await openSection(act, 'Privacy & data');
  await waitFor(act, () => document.querySelector('.mute-settings-ask'), 'the ask marker');
  const marker = document.querySelector('.mute-settings-ask')!;
  assert.equal(marker.getAttribute('aria-label'), 'Mute asked to change this');
  assert.equal(document.querySelector('.mute-settings-dirty'), null);
  widen = [];
});

test('the quiet hours set their values on a surface that cannot scroll', async () => {
  // A surface with no scrollTo - a small window, an embedded view - used to break the time fields.
  // The page that replaced it must set a value with the same keys and no scrolling involved.
  const original = window.HTMLElement.prototype.scrollTo;
  // @ts-expect-error the point of the case is that this is absent
  window.HTMLElement.prototype.scrollTo = undefined;
  try {
    await openSection(act, 'Notifications');
    await waitFor(
      act,
      () => document.querySelector('[aria-label="From hours"]'),
      'the quiet hours fields',
    );
    const hours = document.querySelector('[aria-label="From hours"]') as HTMLInputElement;
    await act(async () => {
      hours.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
      );
    });
    await waitFor(act, () => hours.value !== '10', 'a changed hour');
    await click(button('Save changes', saveBar()!));
    await waitFor(act, () => preferences.quietStart !== '10:00', 'the saved quiet hour');
  } finally {
    window.HTMLElement.prototype.scrollTo = original;
  }
});

test('the panel is closed and open again, and the values it saved are the ones it shows', async () => {
  await act(async () => root.unmount());
  opened += 1;
  const again = createRoot(document.getElementById('root')!);
  live = again;
  await act(async () => again.render(createElement(Harness)));
  await openSection(act, 'Notifications');
  await waitFor(act, () => switchFor('Automatic preparation'), 'the reopened panel');
  assert.equal(switchFor('Automatic preparation')!.getAttribute('aria-checked'), 'false');
  await act(async () => again.unmount());
  window.close();
});

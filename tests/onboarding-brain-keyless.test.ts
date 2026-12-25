import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

// The first screen a keyless installer sees, on the model step.
//
// The step exists to get a key, and it says so in a bubble. While Mute is setting up its own model
// that sentence is wrong twice over: the download is the thing that makes the key unnecessary, and a
// stranger told to go and fetch one at that moment sees a road that looks accidental. This renders
// the step in both states and reads the bubble a person would read.

const script = String.raw`
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { JSDOM } from 'jsdom';
register('file://' + process.cwd() + '/tests/css-stub-loader.mjs');
const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: 'https://mute.fixture.invalid',
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
});
dom.window.Element.prototype.scrollIntoView = function () {};
dom.window.Element.prototype.scrollTo = function () {};
// The step measures itself with a ResizeObserver, which jsdom does not have.
class ObserverStub { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = dom.window.ResizeObserver = ObserverStub;
globalThis.IntersectionObserver = dom.window.IntersectionObserver = ObserverStub;
globalThis.__models = {};
globalThis.fetch = async (path) =>
  String(path).startsWith('/api/models')
    ? Response.json(globalThis.__models)
    : Response.json({});
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Brain } = await import('./src/web/pages/onboarding/steps/brain.tsx');

const base = { connections: [], selection: null, routes: {}, backups: [], light: null };
async function render(localModel) {
  globalThis.__models = localModel ? { ...base, localModel } : base;
  const host = document.createElement('div');
  document.getElementById('root').append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(Brain, { arrived: 'forward', onNext: () => {}, onBack: () => {}, onSkip: () => {} }),
    ),
  );
  // The bubble types itself in, so the text arrives on a timer rather than on the first paint.
  for (let attempt = 0; attempt < 300; attempt++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  const text = (host.textContent || '').replace(/\s+/g, ' ').trim();
  await act(async () => root.unmount());
  host.remove();
  return text;
}

// 1. Setting up its own model: the phase's words, and no key to fetch.
const settingUp = await render({ phase: 'downloading', message: 'Downloading 3 of 8 GB.' });
assert.match(settingUp, /Downloading 3 of 8 GB\./);
assert.doesNotMatch(settingUp, /I need a key/, 'the key bubble stood while a model was downloading');

// 2. No local road: the step asks for a key, exactly as before.
const keyed = await render(undefined);
assert.match(keyed, /I need a key to answer\./);

// 3. A terminal phase is not a download: the key is the way forward again.
const terminal = await render({ phase: 'cannot-run', message: 'Needs 16GB of memory.' });
assert.match(terminal, /I need a key to answer\./);

dom.window.close();
`;

test('the model step shows what Mute is doing instead of asking for a key', async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module'], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (out += chunk));
  child.stdin.end(script);
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
  assert.equal(code, 0, out);
});

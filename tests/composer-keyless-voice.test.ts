import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

// Which voice control a machine is offered, and whether it can be used.
//
// Two states are easy to confuse and the composer must not:
//
// - a keyless install whose local road is still coming. `llmReady` is TRUE there on purpose
//   (turnCanStart counts not-installed, waiting, downloading, starting and ready as carrying - see
//   scripts/lib/first-run-keyless.mjs for the two reds that came of asserting that flag), and
//   nothing can answer yet, so the control has to be dictation: the words go into the draft and
//   nothing is sent. `answerable` is what says so.
// - a machine with its own provider that has not connected yet. `llmReady` is false, so the gate
//   refuses a send and the record button is drawn disabled - the recorder is right, and unusable
//   until something answers, which is the truth of that machine.

const scenario = (configuration: object, models: object, checks: string) => String.raw`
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
// jsdom has no recorder. The hook asks for MediaRecorder and a getUserMedia before it will call
// itself supported, and a browser has both; without them the control would be disabled here for a
// reason that has nothing to do with the wiring under test.
dom.window.MediaRecorder = class {
  static isTypeSupported() {
    return true;
  }
  start() {}
  stop() {}
};
globalThis.MediaRecorder = dom.window.MediaRecorder;
Object.defineProperty(dom.window.navigator, 'mediaDevices', {
  configurable: true,
  value: { getUserMedia: async () => ({ getTracks: () => [] }) },
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
dom.window.Element.prototype.scrollIntoView = function () {};
dom.window.Element.prototype.scrollTo = function () {};
const configuration = ${JSON.stringify(configuration)};
const models = ${JSON.stringify(models)};
globalThis.fetch = async (path) => {
  if (path === '/api/apps') return Response.json([]);
  if (path === '/api/trust') return Response.json({});
  if (path === '/api/models') return Response.json(models);
  // This build can hear, so the voice control is the thing under test rather than the gate.
  if (path === '/api/transcription/status') return Response.json({ enabled: true, voice: 'ready' });
  if (path === '/api/speech') return Response.json({ transcription: true });
  return Response.json({});
};
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Chat } = await import('./src/web/pages/chat.tsx');
// One message, so the page's own "open the bar on a first arrival" rescue does not fire and the
// composer is genuinely at rest - the state the failed run was photographed in.
const state = {
  threadId: 'synthetic-thread',
  messages: [{
    id: 'first-reply',
    role: 'assistant',
    text: 'Here is where you start.',
    createdAt: new Date().toISOString(),
    turnId: 't1',
    attachments: [],
  }],
  turns: [],
  activity: [],
  tasks: [],
  configuration,
  verificationRequests: [],
};
const root = createRoot(document.getElementById('root'));
await act(async () => root.render(createElement(Chat, {
  ownerId: 'synthetic-owner',
  state,
  streams: {},
  refresh: async () => {},
  visible: true,
})));
const settle = async () => {
  for (let attempt = 0; attempt < 200; attempt++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};
await settle();
${checks}
await act(async () => root.unmount());
dom.window.close();
`;

const open = String.raw`
const selector = '.composer-right button.record-button';
// At rest the bar draws its own circle and no composer-right element at all, so the first-run
// check's selector matches nothing there. That is a fact about the page, and the reason the check
// has to open the composer before it waits on that selector.
assert.equal(document.querySelector(selector), null, 'the check selector matched at rest');
const bar = document.querySelector('.composer-resting-bar');
assert.ok(bar, 'no resting bar on a machine at rest');
const field = bar.querySelector('.composer-resting-field') ?? bar;
await act(async () => field.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
for (let attempt = 0; attempt < 200 && !document.querySelector('.composer-right'); attempt++)
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
const control = document.querySelector(selector);
assert.ok(control, 'the composer opened and no voice control was drawn: ' + document.body.innerHTML.slice(0, 400));
// Nothing to send yet, so the row ends at the microphone: the send circle is in the form, disabled,
// and not drawn. It draws itself the moment the draft has something in it.
const send = document.querySelector('.send-button');
assert.ok(send, 'the composer drew no send control at all');
assert.equal(send.disabled, true, 'an empty composer offered a live send');
assert.ok(send.classList.contains('is-resting'), 'an empty composer drew the dead send circle beside the microphone');
`;

const runScript = async (configuration: object, models: object, checks: string) => {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module'], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (out += chunk));
  child.stdin.end(scenario(configuration, models, checks));
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
  return { code, out };
};

test('a keyless install whose local road is still coming is offered dictation, not a recorder', async () => {
  const { code, out } = await runScript(
    { llmReady: true, providerConfigured: false },
    { localModel: { phase: 'not-installed' }, connections: [] },
    `${open}
assert.equal(control.disabled, false, 'the dictation control was drawn unusable');
assert.equal(control.getAttribute('aria-haspopup'), null, 'a recorder was offered where nothing can answer');
assert.equal(control.getAttribute('aria-label'), 'Hold to dictate');`,
  );
  assert.equal(code, 0, out);
});

test('a model that is downloading is not an answer yet, so the machine still dictates', async () => {
  // The longest stretch of a first run: 160 MB arriving with nothing able to answer. `answerable` is
  // false here because the phase is not 'ready', and this case exists so that nobody makes the phase
  // count as answering later - that would hand the keyless person the recorder back, silently.
  const { code, out } = await runScript(
    { llmReady: true, providerConfigured: false },
    { localModel: { phase: 'downloading' }, connections: [] },
    `${open}
assert.equal(control.disabled, false, 'the dictation control was drawn unusable while a model downloads');
assert.equal(control.getAttribute('aria-haspopup'), null, 'a recorder was offered while nothing can answer yet');
assert.equal(control.getAttribute('aria-label'), 'Hold to dictate');`,
  );
  assert.equal(code, 0, out);
});

test('a machine with its own provider that has not connected keeps the recorder, disabled', async () => {
  // The provider term is the only thing holding the recorder here: the local phase is not-installed,
  // so if `answerable` ever stops reading `providerConfigured`, this case is the one that says so.
  const { code, out } = await runScript(
    { llmReady: false, providerConfigured: true },
    { localModel: { phase: 'not-installed' }, connections: [{ id: 'mine' }] },
    `${open}
assert.ok(control.getAttribute('aria-haspopup'), 'the recorder was replaced by dictation on a machine with a provider');
assert.equal(control.disabled, true, 'a machine that cannot send was offered a recorder that looks usable');`,
  );
  assert.equal(code, 0, out);
});

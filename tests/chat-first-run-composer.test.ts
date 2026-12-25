import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

// The first screen of a build that cannot hear.
//
// The composer rests as a circle and opens on a tap (#925), which is a fair trade while the circle
// can do something. On a build with no transcription it cannot: the circle is the only way in, and
// a person who does not tap a microphone they were told cannot hear has no way to say anything at
// all. The page has a rescue for exactly that - it opens the bar itself on a first arrival - but the
// rescue returns early when the conversation already has a message in it, and a first run that
// produced a failure card has one.
//
// So this renders the state the report describes: a failed reply already in the conversation, and a
// transcription read saying this build cannot hear. The only assertion that matters is the one a
// headless run of the real app made: is there anywhere to type.

const script = String.raw`
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { JSDOM } from 'jsdom';
// Components import their stylesheets beside them; this runner cannot load one, and the test is
// about the DOM rather than the CSS.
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
// jsdom has no layout, so the page's own scrolling calls have nowhere to land.
dom.window.Element.prototype.scrollIntoView = function () {};
dom.window.Element.prototype.scrollTo = function () {};
const asked = [];
globalThis.fetch = async (path) => {
  asked.push(String(path));
  if (path === '/api/apps') return Response.json([]);
  if (path === '/api/trust') return Response.json({});
  // The same read the frame's voice bar makes: this build cannot hear.
  if (path === '/api/transcription/status') return Response.json({ enabled: false });
  if (path === '/api/speech') return Response.json({ transcription: false });
  return Response.json({});
};
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Chat } = await import('./src/web/pages/chat.tsx');
// The first run this is about: a failed turn left a card in the conversation, so the page's own
// "open the bar on a first arrival" rule does not fire - there is an arrival already.
const state = {
  threadId: 'synthetic-thread',
  messages: [{
    id: 'failed-reply',
    role: 'assistant',
    text: 'I could not finish this.',
    createdAt: new Date().toISOString(),
    turnId: 't1',
    attachments: [],
  }],
  turns: [],
  activity: [],
  tasks: [],
  configuration: { llmReady: true },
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
// The transcription read lands asynchronously; give it the same window the page itself gets.
for (let attempt = 0; attempt < 200 && !document.querySelector('[contenteditable]'); attempt++)
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
const editable = document.querySelectorAll('[contenteditable]').length;
const circle = document.querySelector('.composer-circle');
assert.ok(
  editable > 0,
  'no way to type on a build that cannot hear (contenteditable ' + editable +
    ', resting circle ' + Boolean(circle) + ', asked ' + asked.join(',') + ')',
);
// And the resting circle, if it is drawn at all, no longer calls itself a microphone.
if (circle) assert.equal(circle.getAttribute('aria-label'), 'Message Mute');
await act(async () => root.unmount());
dom.window.close();
`;

test('a build that cannot hear opens with somewhere to type, not a microphone to tap', async () => {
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

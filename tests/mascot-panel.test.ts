import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

/**
 * The mascot over the transcript.
 *
 * It is the product's face, not a card and not a control: one picture, one word, one dot. The cases
 * below hold the three things that could quietly go wrong - a state with no picture, a word that is
 * drawn rather than written, and a control appearing on a panel that is not one.
 */

register('file://' + process.cwd() + '/tests/css-stub-loader.mjs');

const dom = new JSDOM();

const document = dom.window.document;
/* The panel asks the media query, so the test answers it: motion on unless a case says otherwise. */
let reducedMotion = false;
dom.window.matchMedia = ((query: string) => ({
  matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  onchange: null,
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
Object.assign(globalThis, {
  window: dom.window,
  document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { MascotPanel, mascotStateFrom } = await import('../src/web/components/mascot-panel');

async function render(props: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(MascotPanel, props)));
  const read = {
    state: host.querySelector('.mascot-panel')?.getAttribute('data-state'),
    src: host.querySelector('.mascot-panel-face img')?.getAttribute('src'),
    alt: host.querySelector('.mascot-panel-face img')?.getAttribute('alt'),
    word: host.querySelector('.mascot-panel-word')?.textContent,
    wordRole: host.querySelector('.mascot-panel-word')?.getAttribute('role'),
    buttons: host.querySelectorAll('button').length,
    fixed: host.querySelectorAll('[style*="fixed"]').length,
  };
  await act(async () => root.unmount());
  host.remove();
  return read;
}

test('every state has its own picture and its own word', async () => {
  const seen = new Set<string>();
  for (const state of ['idle', 'listening', 'speaking', 'working', 'waiting']) {
    const read = await render({ state });
    assert.equal(read.state, state);
    assert.equal(read.src, `/mute/mascot/${state}.svg`, `${state} did not carry its own picture`);
    assert.ok(read.word && read.word.length > 0, `${state} had no word`);
    seen.add(read.word!);
  }
  assert.equal(seen.size, 5, 'two states said the same word');
  const assets = new Set<string>();
  for (const state of ['idle', 'listening', 'speaking', 'working', 'waiting'])
    assets.add((await render({ state })).src!);
  assert.equal(assets.size, 5, 'two states shared one file, so the face does not change');
});

test('the light face is a variant, not a second component', async () => {
  const read = await render({ state: 'listening', light: true });
  assert.equal(read.src, '/mute/mascot/listening-light.svg');
});

test('reduced motion takes the still, and motion takes the animated face', async () => {
  reducedMotion = true;
  const still = await render({ state: 'speaking' });
  assert.equal(still.src, '/mute/mascot/speaking-still.svg', 'reduced motion kept the animation');
  reducedMotion = false;
  const moving = await render({ state: 'speaking' });
  assert.equal(moving.src, '/mute/mascot/speaking.svg');
});

test('a state the component does not know settles on idle', async () => {
  const read = await render({ state: 'dancing' });
  assert.equal(read.state, 'idle');
  assert.equal(read.src, '/mute/mascot/idle.svg');
});

test('the word is written, not drawn, and the picture is not a label', async () => {
  const read = await render({ state: 'working' });
  assert.equal(read.word, 'Working');
  assert.equal(read.wordRole, 'status');
  assert.equal(read.alt, '', 'the face is decoration; the word carries the state');
});

test('a panel is not a control and cannot float over the composer', async () => {
  const read = await render({ state: 'working' });
  assert.equal(read.buttons, 0, 'a button appeared on a panel that has no action');
  assert.equal(read.fixed, 0, 'the panel positioned itself out of its column');
});

test('one place decides which state wins', () => {
  assert.equal(mascotStateFrom({}), 'idle');
  assert.equal(mascotStateFrom({ waiting: true }), 'waiting');
  assert.equal(mascotStateFrom({ waiting: true, working: true }), 'working');
  assert.equal(mascotStateFrom({ working: true, speaking: true }), 'speaking');
  assert.equal(mascotStateFrom({ speaking: true, listening: true }), 'listening');
});

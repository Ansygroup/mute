import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

/**
 * The mascot over the transcript.
 *
 * It is the product's face, not a card and not a control: the plush on its white disc, one word
 * under it, one dot. The cases below hold the things that could quietly go wrong - a second picture
 * appearing per state (which would be new art of his character), a word that is drawn rather than
 * written, a control appearing on a panel that is not one, and the motion being dropped.
 */

register('file://' + process.cwd() + '/tests/css-stub-loader.mjs');

const dom = new JSDOM();

const document = dom.window.document;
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
const { MascotPanel, mascotStateFrom, MASCOT_FACE } =
  await import('../src/web/components/mascot-panel');

const STATES = ['idle', 'listening', 'speaking', 'working', 'waiting'];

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

test('every state has its own word, and one picture serves all five', async () => {
  const words = new Set<string>();
  for (const state of STATES) {
    const read = await render({ state });
    assert.equal(read.state, state);
    assert.equal(read.src, '/mute/plush.png', `${state} did not draw the plush`);
    assert.ok(read.word && read.word.length > 0, `${state} had no word`);
    words.add(read.word!);
  }
  assert.equal(words.size, 5, 'two states said the same word');
});

test('the face is the shipped plush, not a picture per state', async () => {
  assert.equal(MASCOT_FACE, '/mute/plush.png');
  const component = readFileSync(process.cwd() + '/src/web/components/mascot-panel.tsx', 'utf8');
  const styles = readFileSync(process.cwd() + '/src/web/design/mascot-panel.css', 'utf8');
  for (const [name, text] of [
    ['component', component],
    ['stylesheet', styles],
  ] as const) {
    assert.ok(
      !text.includes('/mute/mascot'),
      `the ${name} points at a per-state face again; the plush is one picture`,
    );
  }
  // The mark exists for the places the plush cannot be read, and it is the same character.
  assert.ok(readFileSync(process.cwd() + '/public/mute/mark.svg', 'utf8').includes('<path'));
});

test('the motion is the panel’s: the disc bobs, the dot pulses, and reduced motion stops both', () => {
  const styles = readFileSync(process.cwd() + '/src/web/design/mascot-panel.css', 'utf8');
  assert.ok(styles.includes('@keyframes mascot-panel-bob'), 'the disc stopped bobbing');
  assert.ok(styles.includes('@keyframes mascot-panel-pulse'), 'the dot stopped pulsing');
  assert.ok(
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/.test(styles),
    'reduced motion no longer stops the animation',
  );
  for (const state of ['listening', 'speaking', 'working'])
    assert.ok(
      styles.includes(`[data-state='${state}'] .mascot-panel-dot`),
      `${state} does not pulse its dot, so it moves like a resting face`,
    );
});

test('a state the component does not know settles on idle', async () => {
  const read = await render({ state: 'dancing' });
  assert.equal(read.state, 'idle');
  assert.equal(read.word, 'Here');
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

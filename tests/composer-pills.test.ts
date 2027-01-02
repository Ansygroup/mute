import assert from 'node:assert/strict';
import test from 'node:test';
import { PILL_MATCHER } from '../scripts/lib/browser-driver.mjs';

/*
 * The composer dump's `pills` field is what names the state a stuck run was actually in. Run 566 was
 * red with `Reconnecting...` on screen and the dump said nothing about it: the matcher kept only leaf
 * elements and only three words. A notice with a dismiss button is not a leaf, and a pill drawn with
 * an icon beside its text is not either, so the state was on screen and invisible.
 */

async function pillsFor(html: string) {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<body>${html}</body>`);
  // The matcher runs in the page, where `document` is the global; here it is the fixture's.
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  try {
    const matcher = new Function(`return ${PILL_MATCHER}`) as () => string[];
    return matcher() as string[];
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
    dom.window.close();
  }
}

test('a pill with an icon beside its text is still found', async () => {
  // The shape that was invisible: the element has a child, so it is not a leaf.
  assert.deepEqual(await pillsFor('<div class="pill"><svg></svg>Reconnecting…</div>'), [
    'Reconnecting…',
  ]);
});

test('a notice with a dismiss button is still found', async () => {
  assert.deepEqual(
    await pillsFor('<div role="status">Offline<button aria-label="Dismiss">x</button></div>'),
    ['Offline'],
  );
});

test('the states a person can be shown are all named', async () => {
  for (const text of [
    'Connection lost',
    'No connection',
    'Disconnected',
    "Can't reach the browser",
  ]) {
    assert.deepEqual(await pillsFor(`<p>${text}</p>`), [text], text);
  }
});

test('a word that only looks like a state is not reported', async () => {
  assert.deepEqual(await pillsFor('<p>Connecting to the browser…</p>'), []);
  assert.deepEqual(await pillsFor('<p>Working. Hold the circle to stop it.</p>'), []);
});

test('the words are counted once, on the element that carries them', async () => {
  assert.deepEqual(await pillsFor('<div><span>Offline</span></div>'), ['Offline']);
});

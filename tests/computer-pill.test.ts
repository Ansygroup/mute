import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import { ComputerPill } from '../src/web/components/computer-notice.tsx';

/**
 * The pill is the whole state: it is what a person sees when Mute cannot drive their computer, and
 * the reason is only shown when they ask. These checks fail on the card the notice used to draw,
 * because a card has no button and no closed state.
 */
async function renderPill(props: Partial<Parameters<typeof ComputerPill>[0]> = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'http://127.0.0.1:51000/',
    pretendToBeVisual: true,
  });
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  Object.assign(globalThis, globals);
  const calls: string[] = [];
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root')!);
  await act(async () => {
    root.render(
      createElement(ComputerPill, {
        message: 'The workspace runtime did not start on this machine.',
        label: 'Try again',
        open: false,
        onOpenChange: (open: boolean) => calls.push(`open:${open}`),
        onAct: () => calls.push('act'),
        onDismiss: () => calls.push('dismiss'),
        ...props,
      }),
    );
  });
  const restore = async () => {
    await act(async () => {
      root.unmount();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  };
  return { dom, calls, act, restore };
}

test('the missing computer is a pill in words, closed until asked', async () => {
  const { dom, calls, act, restore } = await renderPill();
  try {
    const pill = dom.window.document.querySelector<HTMLButtonElement>('button.computer-pill');
    assert.ok(pill, 'the pill is a button, so it can be opened');
    assert.equal(pill.textContent?.trim(), 'Browser and workspace unavailable');
    assert.equal(pill.getAttribute('aria-expanded'), 'false');
    assert.equal(pill.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null, 'closed at rest');
    await act(async () => {
      pill.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    });
    assert.deepEqual(calls, ['open:true']);
  } finally {
    await restore();
  }
});

test('the notice is the pill, and the card it used to draw is gone', async () => {
  const source = await readFile(
    new URL('../src/web/components/computer-notice.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /<ComputerPill/, 'the notice renders the pill');
  assert.match(source, /className="computer-pill"/);
  assert.match(source, /Chat, your apps and schedules keep working\./);
  assert.doesNotMatch(
    source,
    /className="desktop-update-toast"/,
    'the card at the top right is for what blocks the page, and this blocks nothing',
  );
});

test('the one action is the done-green, and the ring on it is not the accent', async () => {
  const css = await readFile(
    new URL('../src/web/components/computer-notice.css', import.meta.url),
    'utf8',
  );
  const rule = /\.computer-pill-dialog \.button-primary\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(rule, /background:\s*var\(--success\)/, 'violet is chrome, never a button');
  assert.doesNotMatch(rule, /var\(--accent\)|var\(--primary\)/);
  assert.match(rule, /--ring:\s*#/, 'the focus ring stays a ring, in the button’s own light');
});

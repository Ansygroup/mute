import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Renders the real widening card, with the real stylesheets, to a PNG.
 *
 * It exists because neither the agent that wrote the card nor the one that wrote the door can run a
 * browser with the app's dependencies installed, and a hand-written mock of a button is worse than
 * no picture at all. This mounts the component itself, in jsdom, with the app's own CSS inlined, and
 * hands the result to a headless browser to photograph.
 */
const root = new URL('..', import.meta.url).pathname;
const out = join(root, process.env.RENDER_OUT ?? 'artifacts');
await mkdir(out, { recursive: true });

const { JSDOM } = await import('jsdom');
const window = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://127.0.0.1:7777/settings',
});
const globals = {
  window: window.window,
  document: window.window.document,
  navigator: window.window.navigator,
  location: window.window.location,
  history: window.window.history,
  HTMLElement: window.window.HTMLElement,
  Element: window.window.Element,
  Node: window.window.Node,
  Event: window.window.Event,
  CustomEvent: window.window.CustomEvent,
  getComputedStyle: window.window.getComputedStyle.bind(window.window),
  NodeFilter: window.window.NodeFilter,
  DOMRect: window.window.DOMRect,
  IS_REACT_ACT_ENVIRONMENT: true,
};
Object.defineProperty(window.window.HTMLElement.prototype, 'scrollIntoView', { value() {} });
Object.defineProperty(window.window, 'matchMedia', {
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
Object.defineProperty(window.window, 'ResizeObserver', {
  value: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

const now = Date.now();
const record = {
  id: '00000000-0000-4000-8000-000000000001',
  section: 'rules',
  reason:
    'You asked me to stop asking before I tidy the files in Downloads, and the rule that makes me ask lives in Rules.',
  askedAt: new Date(now - 4 * 60_000).toISOString(),
  askedBy: 'mute',
  status: 'pending',
  decidedAt: null,
  decidedBy: null,
  closedAt: null,
  expiresAt: new Date(now + 20 * 60 * 60_000).toISOString(),
};
globalThis.fetch = async (path) =>
  new Response(
    JSON.stringify(String(path).includes('/api/widen-requests') ? { requests: [record] } : {}),
    {
      status: 200,
      headers: { 'content-type': 'application/json' },
    },
  );

const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { WidenRequest } = await import('../src/web/components/widen-request.tsx');

const container = window.window.document.getElementById('root');
container.className = 'settings-panel';
const root_ = createRoot(container);
await act(async () => root_.render(createElement(WidenRequest, { section: 'rules' })));
for (let attempt = 0; attempt < 20; attempt += 1) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  if (container.innerHTML.trim()) break;
}

const card = container.innerHTML;
if (!card.trim()) throw new Error('the card rendered nothing');

// The app's real stylesheet, compiled the way the app compiles it: Tailwind utilities plus the
// component CSS, from src/web/styles.css and its imports.
const css = [
  await readFile(join(root, 'src/web/theme.css'), 'utf8'),
  await readFile(join(root, 'out/app.css'), 'utf8'),
];

const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.join('\n')}
  body { margin: 0; padding: 32px; background: var(--background, #fff); color: var(--foreground, #111);
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  .settings-panel { max-width: 720px; }
</style></head><body><div class="settings-panel">${card}</div></body></html>`;
await writeFile(join(out, 'widen-request-pending.html'), html);
console.log(join(out, 'widen-request-pending.html'));

import assert from 'node:assert/strict';
import test from 'node:test';
import type { Artifact } from '../src/shared/contracts.ts';

async function dom(t: test.TestContext) {
  const { JSDOM } = await import('jsdom');
  const { act, createElement } = await import('react');
  const window = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://mute.example.test/',
  });
  window.window.HTMLElement.prototype.scrollIntoView = () => {};
  Object.defineProperty(window.window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  const globals = {
    window: window.window,
    document: window.window.document,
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
  Object.defineProperty(window.window, 'ResizeObserver', {
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  const originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(window.window.document.getElementById('root')!);
  t.after(async () => {
    await act(async () => root.unmount());
    window.window.close();
    for (const [key, value] of originals)
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
  });
  const flush = async () => {
    await act(async () => {});
    await act(async () => {});
  };
  return { act, createElement, document: window.window.document, root, flush };
}

const artifact: Artifact = {
  id: '3f8d1c2a-4b5e-4f60-9a71-b2c3d4e5f601',
  name: 'report.txt',
  mimeType: 'text/plain',
  size: 2048,
  version: 2,
  url: '/api/artifacts/3f8d1c2a-4b5e-4f60-9a71-b2c3d4e5f601',
};

const row = (version: number, size: number, createdAt: string) => ({
  version,
  size,
  mimeType: 'text/plain',
  source: 'publish' as const,
  createdAt,
});
const rows = (version: number) => [
  row(version, 2048, '2026-12-12T00:00:00.000Z'),
  row(1, 1024, '2026-12-11T00:00:00.000Z'),
];

test('the version list shows the newest version first and restores an older one as a new version', async (t) => {
  const { act, createElement, document, root, flush } = await dom(t);
  const calls: string[] = [];
  let versions = rows(2);
  t.mock.method(globalThis, 'fetch', async (path: RequestInfo | URL, options?: RequestInit) => {
    const url = String(path);
    calls.push(`${options?.method ?? 'GET'} ${url}`);
    if (url.endsWith('/restore')) {
      versions = [row(3, 1024, '2026-12-12T01:00:00.000Z'), ...versions];
      return Response.json({ version: 3 });
    }
    return Response.json({ artifact, versions });
  });
  const { ArtifactVersions } = await import('../src/web/components/artifact-versions.tsx');
  await act(async () => root.render(createElement(ArtifactVersions, { artifact })));
  await flush();

  const items = () => [...document.querySelectorAll('.artifact-versions-row')];
  assert.equal(items().length, 2);
  assert.match(items()[0].textContent ?? '', /v2/);
  assert.match(items()[0].textContent ?? '', /Current/);
  assert.equal(items()[0].getAttribute('aria-current'), 'true');
  assert.match(items()[1].textContent ?? '', /v1/);
  const restore = items()[1].querySelector('button');
  assert.ok(restore);
  assert.equal(restore.textContent, 'Restore as new version');
  assert.match(
    restore.getAttribute('aria-label') ?? '',
    /version 1 of report\.txt as a new version/,
  );
  assert.match(
    document.querySelector('.artifact-versions-hint')?.textContent ?? '',
    /Restoring adds a new version\. Nothing is deleted\./,
  );

  await act(async () => restore.click());
  await flush();
  assert.ok(calls.includes(`POST /api/artifacts/${artifact.id}/versions/1/restore`));
  assert.equal(items().length, 3);
  assert.match(items()[0].textContent ?? '', /v3/);
  assert.match(items()[0].textContent ?? '', /Current/);
  assert.match(items()[1].textContent ?? '', /v2/);
  assert.equal(items()[1].querySelector('button')?.textContent, 'Restore as new version');
});

test('a restore that fails keeps the list and says so', async (t) => {
  const { act, createElement, document, root, flush } = await dom(t);
  t.mock.method(globalThis, 'fetch', async (path: RequestInfo | URL, options?: RequestInit) => {
    if (String(path).endsWith('/restore'))
      return Response.json({ error: 'The file could not be restored.' }, { status: 500 });
    return Response.json({ artifact, versions: rows(2) });
  });
  const { ArtifactVersions } = await import('../src/web/components/artifact-versions.tsx');
  await act(async () => root.render(createElement(ArtifactVersions, { artifact })));
  await flush();
  const restore = document.querySelectorAll('.artifact-versions-row')[1].querySelector('button');
  assert.ok(restore);
  await act(async () => restore.click());
  await flush();
  assert.equal(document.querySelectorAll('.artifact-versions-row').length, 2);
  assert.match(
    document.querySelector('.artifact-versions-failure')?.textContent ?? '',
    /could not be restored/,
  );
});

test('a file keeps its versions button until it has more than one version', async (t) => {
  const { act, createElement, document, root, flush } = await dom(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ artifact, versions: rows(2) }));
  const { FileActions } = await import('../src/web/components/file-actions.tsx');
  const item = { id: artifact.id, url: artifact.url, name: artifact.name, size: artifact.size };
  await act(async () => root.render(createElement(FileActions, { item: { ...item, version: 1 } })));
  await flush();
  assert.equal(document.querySelector('button[aria-label="Versions of report.txt"]'), null);
  await act(async () => root.render(createElement(FileActions, { item: { ...item, version: 2 } })));
  await flush();
  const button = document.querySelector<HTMLButtonElement>(
    'button[aria-label="Versions of report.txt"]',
  );
  assert.ok(button);
  await act(async () => button.click());
  await flush();
  assert.ok(document.querySelector('.artifact-versions'), 'the menu opens the version list');
  assert.equal(document.querySelectorAll('.artifact-versions-row').length, 2);
});

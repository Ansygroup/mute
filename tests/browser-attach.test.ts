import assert from 'node:assert/strict';
import test from 'node:test';

// The driver is a script rather than a typed module, so its shape is named here.
const { attachedSocketPath } = (await import('../scripts/lib/browser-driver.mjs')) as unknown as {
  attachedSocketPath: (port: number) => Promise<string>;
};

// Release-verify run 50677094583 job 156374084663: the port answered after 1,060ms, then the check
// Died with "TypeError: Invalid URL". Attaching left the socket path undefined, so the address it
// Built was ws://127.0.0.1:9222undefined. The app prints the path it really serves on its stderr:
// DevTools listening on ws://127.0.0.1:9222/devtools/browser/47f9d20a-….

test('attaching reads the socket path the running browser publishes', async () => {
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    return Response.json({
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/47f9d20a-db31-4fd9-bef7',
    });
  }) as typeof fetch;
  try {
    assert.equal(await attachedSocketPath(9222), '/devtools/browser/47f9d20a-db31-4fd9-bef7');
    assert.deepEqual(asked, ['http://127.0.0.1:9222/json/version']);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a port that answers something other than its version is named, not built into a bad address', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('', { status: 404 })) as typeof fetch;
  try {
    await assert.rejects(attachedSocketPath(9222), /answered 404, not its version/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// The app opens a setup window and swaps it for its own page when the runtime is ready. Attaching to
// The setup page loses the session the moment it is replaced: release-verify run 50688172756 failed
// With "Session with given id not found. (Runtime.evaluate)" five seconds after the runtime was
// Ready, while the setup page was the first page target.
test('the page to drive is the app page, not the setup window that is about to be replaced', async () => {
  const { drivablePage } = (await import('../scripts/lib/browser-driver.mjs')) as unknown as {
    drivablePage: (targets: { type: string; url: string; targetId: string }[]) => unknown;
  };
  const targets = [
    { type: 'page', url: 'nod-setup://app/index.html', targetId: 'setup' },
    { type: 'page', url: 'devtools://devtools/bundled/inspector.html', targetId: 'devtools' },
    { type: 'page', url: 'http://127.0.0.1:4310/', targetId: 'app' },
    { type: 'background_page', url: 'http://127.0.0.1:4310/', targetId: 'worker' },
  ];
  assert.deepEqual(drivablePage(targets), {
    type: 'page',
    url: 'http://127.0.0.1:4310/',
    targetId: 'app',
  });
  assert.equal(drivablePage(targets.slice(0, 1)), undefined);
});

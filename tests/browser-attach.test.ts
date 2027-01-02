import assert from 'node:assert/strict';
import test from 'node:test';

// The driver is a script rather than a typed module, so its shape is named here.
const { attachedSocketPath, redactor } =
  (await import('../scripts/lib/browser-driver.mjs')) as unknown as {
    attachedSocketPath: (port: number) => Promise<string>;
    redactor: (key: string) => {
      redact: (text: string) => string;
      carries: (text: string) => boolean;
    };
  };

// A check that holds no key still has to report its own failure. `redactor('')` split on every
// Character, so the Windows first-run check printed fREDACTEDRREDACTED... where the line saying what
// Broke should have been, and the run named no cause at all.
test('a redactor built with no key leaves every line alone', () => {
  const guard = redactor('');
  assert.equal(
    guard.redact('the models section never named a model'),
    'the models section never named a model',
  );
  assert.equal(guard.carries('anything at all'), false);
});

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

// The app's own page is the setup page at mute-setup://app/index.html, and it stays that page after
// The runtime is prepared: release-verify run 50691301557 found only that page 24 seconds after
// "Local runtime prepared.". The page does reload when the engine comes up, which is what killed the
// Session in run 50688172756, so the driver re-attaches rather than avoiding the page.
test('the page to drive is the app page, and the setup page is the app page', async () => {
  const { drivablePage } = (await import('../scripts/lib/browser-driver.mjs')) as unknown as {
    drivablePage: (targets: { type: string; url: string; targetId: string }[]) => unknown;
  };
  const targets = [
    { type: 'page', url: 'mute-setup://app/index.html?firstSetup=true', targetId: 'setup' },
    { type: 'page', url: 'devtools://devtools/bundled/inspector.html', targetId: 'devtools' },
    { type: 'background_page', url: 'http://127.0.0.1:4310/', targetId: 'worker' },
  ];
  assert.deepEqual(drivablePage(targets), {
    type: 'page',
    url: 'mute-setup://app/index.html?firstSetup=true',
    targetId: 'setup',
  });
  assert.equal(
    drivablePage([{ type: 'background_page', url: 'http://127.0.0.1:4310/', targetId: 'worker' }]),
    undefined,
  );
});

// Both windows are loopback now: the setup document is served by the app's own child server, so the
// prefix that used to tell them apart names both. The engine's address is the one the app writes
// down, and a check that cannot read it refuses instead of driving the first page it finds.
test('two loopback windows are told apart by the written engine origin, not by the prefix', async () => {
  const { unidentifiedPage } = (await import('../scripts/lib/browser-driver.mjs')) as unknown as {
    unidentifiedPage: (input: { wanted: string; engineOrigin?: string; seen: string[] }) => Error;
  };
  const engine = 'http://127.0.0.1:4310';
  const document = 'http://127.0.0.1:4311/9f3a/index.html?firstSetup=true';
  assert.equal(document.startsWith('http://127.0.0.1:'), true, 'the prefix matches both windows');
  assert.equal(document.startsWith(engine), false);
  assert.equal(engine.startsWith(engine), true);

  const refusal = unidentifiedPage({ wanted: 'chat', engineOrigin: engine, seen: [document] });
  assert.match(refusal.message, /cannot tell the chat window from the other one/);
  assert.match(refusal.message, /looked for the engine's address http:\/\/127\.0\.0\.1:4310/);
  assert.match(refusal.message, /the pages open were http:\/\/127\.0\.0\.1:4311/);

  const blind = unidentifiedPage({ wanted: 'chat', seen: [] });
  assert.match(blind.message, /the app wrote no engine-origin file/);
  assert.match(blind.message, /no pages at all/);
});

// A first run has two windows open at once: the setup document and the chat the app opens behind it.
// Taking the first page drove the setup document and waited for a composer it does not have, so a
// check that wants the chat asks for it by its address, which is the engine's own origin.
test('the chat page is chosen by its address while the setup window is still open', async () => {
  const { drivablePage } = (await import('../scripts/lib/browser-driver.mjs')) as unknown as {
    drivablePage: (
      targets: { type: string; url: string; targetId: string }[],
      urlPrefix?: string,
    ) => unknown;
  };
  const targets = [
    { type: 'page', url: 'mute-setup://app/index.html?firstSetup=true', targetId: 'setup' },
    { type: 'page', url: 'http://127.0.0.1:4310/', targetId: 'chat' },
  ];
  assert.equal((drivablePage(targets) as { targetId: string }).targetId, 'setup');
  assert.equal(
    (drivablePage(targets, 'http://127.0.0.1:') as { targetId: string }).targetId,
    'chat',
  );
  assert.equal(drivablePage([targets[0]!], 'http://127.0.0.1:'), undefined);
});

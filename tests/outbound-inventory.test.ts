import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

/**
 * Every file under src/ (not the browser UI) that can open a network connection by itself. A new
 * file that does so fails this test until it is listed here with the reason its destination is safe.
 * "Safe" means one of: a fixed address in the code, an address the owner configured, a local address,
 * a request made inside the page by the browser, or a request that goes through the public-address
 * check in src/providers/agent-browser/network.ts (resolve first, refuse private addresses, connect
 * to the checked address). This is the review gate, not the check itself.
 */
const reviewed: Record<string, string> = {
  'src/frame/use-server.ts':
    "same-origin request from the page itself: the read, the stream and the writes use relative URLs, and the browser sends the owner's access cookie",
  'src/providers/agent-browser/browser-watch.ts': 'WebSocket to the local DevTools address',
  'src/providers/agent-browser/devtools.ts': 'WebSocket to the local DevTools address',
  'src/providers/agent-browser/downloads.ts':
    'fetch runs inside the page for a same-origin URL; the browser sends it through the guarded proxy',
  'src/providers/agent-browser/index.ts': 'WebSocket to 127.0.0.1',
  'src/providers/attribution.ts': 'adds headers; the caller names a fixed provider address',
  'src/providers/local-tts/models.ts':
    'fixed huggingface.co address, revision pinned by commit, bytes checked against a recorded sha256',
  'src/providers/local-voice/offline-stt.ts':
    'fixed huggingface.co address, with the repository and the commit written as literals in the file so no environment variable or setting can move them; the three files are requested once, when one is missing or fails its check, and each must match a recorded byte size and sha256 before it is used; that download is the only network access in an otherwise offline path, since recognition itself runs on the machine',
  'src/providers/local-translate/models.ts':
    'fixed huggingface.co address, revision pinned by commit, bytes checked against a recorded sha256',
  'src/providers/decisions.ts': 'fixed OpenRouter address, redirects refused',
  'src/providers/google-flights.ts': 'Google Flights address built by the provider',
  'src/providers/otlp/telemetry.ts': 'collector address the owner configured',
  'src/providers/pi/memory-curator.ts': 'passes the model provider request through',
  'src/providers/posthog/analytics.ts': 'fixed analytics address',
  'src/runtime/browser-run.ts': 'replaces the network calls with a refusal inside a run',
  'src/server/integration-browser-hosted.ts': 'same-origin request from the injected page script',
  'src/server/integration-browser.ts': 'same-origin request from the injected page script',
};

const pattern = /\bfetch\(|\bhttps?\.request\b|new WebSocket\(/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'web') out.push(...sourceFiles(path));
    } else if (path.endsWith('.ts')) out.push(path);
  }
  return out;
}

const found = sourceFiles('src')
  .filter((path) => pattern.test(readFileSync(path, 'utf8')))
  .map((path) => path.split('\\').join('/'))
  .toSorted();

test('every file that opens a network connection has been reviewed', () => {
  const unreviewed = found.filter((path) => !(path in reviewed));
  assert.deepEqual(
    unreviewed,
    [],
    'New outbound code. Check where its destination comes from, then list it with the reason.',
  );
});

test('the reviewed list holds no file that no longer opens a connection', () => {
  const stale = Object.keys(reviewed).filter((path) => !found.includes(path));
  assert.deepEqual(stale, [], 'Remove these from the reviewed list.');
});

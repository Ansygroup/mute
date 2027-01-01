import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

const root = new URL('..', import.meta.url).pathname;
const src = join(root, 'src');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'web' ? [] : files(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

// A file makes outbound requests when it calls fetch() or imports an HTTP client from node.
const outbound = /(^|[^.\w])fetch\(|from 'node:https?'|from 'https?'|undici/m;
const guard = /publicUrl|publicLookup|browserUrl|createBrowserProxy/;

// Where the address is chosen by a user, a page or a model: it must go through the public-address
// Check (publicUrl on the resolved address, publicLookup again at connect time).
const guarded = [
  'providers/agent-browser/network.ts',
  'providers/discovered/remote.ts',
  'providers/public-web/link-preview.ts',
];

// Where the address is a fixed vendor host, a configured endpoint, our own origin, or no request
// At all (a type-only import). Adding a file here is a decision someone has to make on purpose.
const fixed: Record<string, string> = {
  'frame/use-server.ts':
    'relative URLs only, so the destination is the origin the page was served from',
  'providers/agent-browser/index.ts':
    'the debugging socket of the browser this app launched: the host comes from our own cdpUrl, not from a user, a page or a model, and the page socket is refused unless it is ws://127.0.0.1:',
  'providers/agent-browser/downloads.ts':
    'fetch runs inside the browser, whose traffic goes through createBrowserProxy',
  'providers/attribution.ts': 'wraps the fetch of a fixed vendor client',
  'providers/decisions.ts': 'fixed openrouter.ai host, redirects refused',
  'providers/google-flights.ts': 'fixed Google host, query built from validated search fields',
  'providers/otlp/telemetry.ts': 'operator-configured collector endpoint',
  'providers/posthog/analytics.ts': 'operator-configured analytics host',
  'providers/local-tts/models.ts':
    'fixed huggingface.co host, revision pinned by commit, bytes checked against a recorded sha256',
  'providers/local-voice/offline-stt.ts':
    'fixed huggingface.co host, with the repository and the commit written as literals in the file rather than built from a base anything can set; three files, each requested once and checked against a recorded byte size and sha256 before use',
  'providers/local-translate/models.ts':
    'fixed huggingface.co host, revision pinned by commit, bytes checked against a recorded sha256',
  'providers/pi/index.ts': 'model provider calls, browser addresses go through the guard',
  'providers/pi/memory-curator.ts': 'model provider fetch passed through unchanged',
  'providers/pi/models.ts': 'local loopback server for models',
  'server/app.ts': 'type-only node:http import',
  'server/browser-live.ts': 'type-only node:http import',
  'server/integration-browser.ts': 'script that runs on our own origin',
  'server/live-transcription.ts': 'type-only node:http import',
  'server/integration-browser-hosted.ts': 'script that runs on our own origin',
};

test('every file that makes outbound requests is either guarded or a recorded fixed destination', () => {
  const found = files(src)
    .filter((path) => outbound.test(readFileSync(path, 'utf8')))
    .map((path) => relative(src, path))
    .sort();
  const known = new Set([...guarded, ...Object.keys(fixed)]);
  const unclassified = found.filter((name) => !known.has(name));
  assert.deepEqual(
    unclassified,
    [],
    `new outbound request sites: guard them with publicUrl/publicLookup, or record why the destination is fixed: ${unclassified.join(', ')}`,
  );
  const gone = [...known].filter((name) => !found.includes(name));
  assert.deepEqual(gone, [], `listed files no longer make outbound requests: ${gone.join(', ')}`);
});

test('every guarded site still uses the public-address check', () => {
  for (const name of guarded)
    assert.match(readFileSync(join(src, name), 'utf8'), guard, `${name} lost its guard`);
});

test('the browser the download script runs in is started behind the public-address proxy', () => {
  // This used to lock onto one variable name and failed when the proxy moved onto each entry: it was still created and still passed to the launch, only the name changed, so the test now checks the property instead.
  const source = readFileSync(join(src, 'providers/agent-browser/index.ts'), 'utf8');
  assert.match(source, /createBrowserProxy\(/, 'the browser no longer creates the proxy');
  assert.match(
    source,
    /'--proxy',\s*proxyUrl/,
    'a browser is launched without the proxy its entry created',
  );
});

test('the public-address check refuses private, loopback, link-local and metadata addresses', async () => {
  const { isPublicAddress } = await import('../src/providers/agent-browser/network.ts');
  for (const address of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
  ])
    assert.equal(isPublicAddress(address), false, address);
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])
    assert.equal(isPublicAddress(address), true, address);
});

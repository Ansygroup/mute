import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import {
  cspApplies,
  cspDirectives,
  cspReportOnly,
  cspReportOnlyHeader,
} from '../src/server/csp.ts';

/*
 * A report-only policy cannot break the interface, so what it must not do is drift from the app it
 * describes: a page that starts loading a third-party frame or a websocket would report a violation
 * that looks like a bug in the policy. This test reads the app and keeps the two together.
 */
async function sources(directory: string): Promise<Array<{ path: string; text: string }>> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files: Array<{ path: string; text: string }> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/\.(tsx?|jsx?|css)$/.test(entry.name)) continue;
    const path = join(entry.parentPath ?? directory, entry.name);
    files.push({ path, text: await readFile(path, 'utf8') });
  }
  return files;
}

test('the policy is delivered report-only, so it cannot break a page', () => {
  assert.equal(cspReportOnlyHeader, 'Content-Security-Policy-Report-Only');
  assert.match(cspReportOnly, /script-src 'self'/);
  assert.doesNotMatch(cspReportOnly, /script-src[^;]*unsafe-inline/);
});

test('the shell needs no inline script', async () => {
  const html = await readFile('index.html', 'utf8');
  for (const tag of html.match(/<script\b[^>]*>/g) ?? [])
    assert.match(tag, /\ssrc=/, `an inline script would need a policy change: ${tag}`);
});

test('every stream the app opens is same-origin', async () => {
  const files = await sources('src/web');
  const streams = files.flatMap((file) =>
    [...file.text.matchAll(/new (?:EventSource|WebSocket)\(\s*([^,)]+)/g)].map((match) => ({
      path: file.path,
      target: match[1]!.trim(),
    })),
  );
  assert.ok(streams.length, 'the chat stream should still be an EventSource');
  for (const { path, target } of streams)
    assert.match(
      target,
      /^[`'"]\//,
      `${path} opens ${target}, which connect-src 'self' would block`,
    );
});

test('every frame the app loads is named in frame-src', async () => {
  const files = await sources('src/web');
  const hosts = new Set<string>();
  for (const file of files)
    for (const match of file.text.matchAll(/src=\{?[`'"](https:\/\/([a-z0-9.-]+\.[a-z]{2,}))/gi))
      hosts.add(match[2]!.toLowerCase());
  assert.ok(hosts.size, 'the map embeds should still be found');
  const allowed = cspDirectives['frame-src']!;
  for (const host of hosts)
    assert.ok(
      allowed.some((source) => source.includes(host)),
      `${host} is loaded by a frame and is not in frame-src: ${allowed.join(' ')}`,
    );
});

test('the policy reaches a page and not a JSON reply', () => {
  assert.equal(cspApplies('GET', { 'sec-fetch-dest': 'document' }), true);
  assert.equal(cspApplies('GET', { accept: 'text/html,application/xhtml+xml' }), true);
  assert.equal(cspApplies('GET', { accept: 'application/json' }), false);
  assert.equal(cspApplies('POST', { 'sec-fetch-dest': 'document' }), false);
});

test('the server sends it as report-only', async () => {
  const access = await readFile('src/server/access.ts', 'utf8');
  assert.match(access, /cspReportOnlyHeader/);
  assert.doesNotMatch(
    access,
    /\.header\(\s*'Content-Security-Policy'\s*,\s*cspReportOnly\s*\)/,
    'enforcement is a second change, once a real session reports no violations',
  );
});

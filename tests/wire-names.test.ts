// A wire name that is renamed on one side stops the two sides talking, and nothing says so.
//
// On 2026-12-20 #972 renamed every "nod" the owner can see to "Mute" and took a request header
// With it: the sign-in bridge page sent `X-Mute-Bridge` while the route that answers it still
// Required `x-nod-bridge`, so every sign-in was refused 403 and `check-live` stayed red for 30
// Runs. The header was not user-visible, so the rename had no reason to touch it.
//
// A name that travels between two processes - a request header, an environment variable, a URL
// Scheme - is one name in two places, and a rename has to reach both or neither. This fails when
// Both spellings are live in the product's own code, which is what a half-finished rename looks
// Like. Tests are out of scope on purpose: a test may send a forged header to prove it is refused.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const product = ['src', 'desktop/main', 'desktop/scripts', 'bin', 'scripts', 'deployment'];
const source = /\.(?:[cm]?[jt]sx?|mjs)$/;
const wire = /\b(x-(?:nod|mute)-[a-z0-9-]+|(?:NOD|MUTE)_[A-Z0-9_]+)\b/gi;

async function files(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      found.push(...(await files(path)));
    } else if (source.test(extname(entry.name))) found.push(path);
  }
  return found;
}

/** Every wire name in the product's own code, grouped by the part a rename leaves behind. */
export function groupWireNames(sources: Array<{ path: string; text: string }>) {
  const groups = new Map<string, Set<string>>();
  for (const file of sources)
    for (const match of file.text.matchAll(wire)) {
      const name = match[1]!;
      const header = /^x-/i.test(name);
      /*
       * An action name is not a wire name. It is stored data: an approval row and a standing rule
       * keep the spelling they were written under, and the migration's whole job is that both
       * spellings keep resolving, so NOD_browser next to MUTE_browser here is the intended state,
       * not a split. The difference is case: an environment variable is uppercase after the prefix,
       * an action name is not. Action names are governed by the ceiling and by
       * src/shared/action-spelling.ts, and this test would otherwise fail on the migration itself.
       */
      if (!header && /[a-z]/.test(name.slice(name.indexOf('_') + 1))) continue;
      const prefix = header ? /^x-(nod|mute)-/i : /^(NOD|MUTE)_/;
      const spelling = name.match(prefix)?.[1]?.toLowerCase();
      if (!spelling) continue;
      const suffix = header
        ? name.slice(name.indexOf('-', 2)).toLowerCase()
        : name.slice(name.indexOf('_'));
      const key = `${header ? 'header' : 'environment'}${suffix}`;
      const group = groups.get(key) ?? new Set<string>();
      group.add(spelling);
      groups.set(key, group);
    }
  return new Map([...groups].filter(([, spellings]) => spellings.size > 1));
}

test('no wire name is live under both the old and the new spelling', async () => {
  const paths = (
    await Promise.all(product.map((directory) => files(join(root, directory))))
  ).flat();
  const sources = await Promise.all(
    paths.map((path) => readFile(path, 'utf8').then((text) => ({ path, text }))),
  );
  assert.ok(sources.length > 0, 'no source files were read, so this check proved nothing');
  const split = groupWireNames(sources);
  assert.deepEqual(
    [...split].map(([name, spellings]) => `${name}: ${[...spellings].sort().join(' and ')}`),
    [],
    'A wire name is live under two spellings, so one side of a rename was left behind.',
  );
});

// The check above only sees a name when both spellings are live at once. A name
// that is stale on every side at the same time is invisible to it, which is how
// x-nod-feedback-token and x-nod-traces-token survived the rename: the docs, the
// webhook providers and deployment/release/traces.mjs all still agreed with each
// other. This test looks for the old prefix itself, so agreement is not enough.
test('no request header carries the old prefix', async () => {
  const paths = (
    await Promise.all(product.map((directory) => files(join(root, directory))))
  ).flat();
  const sources = await Promise.all(
    paths.map((path) => readFile(path, 'utf8').then((text) => ({ path, text }))),
  );
  // The Composio proxy headers are signed for a service that runs outside this
  // repository, so they are a contract with someone else's deployment and cannot
  // move in the same commit as our own names. Everything else is ours on both
  // sides and has no excuse.
  const external = new Set([
    'x-nod-public-key',
    'x-nod-timestamp',
    'x-nod-request-id',
    'x-nod-signature',
    'x-nod-content-sha256',
  ]);
  const stale: string[] = [];
  for (const file of sources)
    for (const match of file.text.matchAll(/\bx-nod-[a-z0-9-]+/gi))
      if (!external.has(match[0].toLowerCase()))
        stale.push(`${file.path.slice(root.length)}: ${match[0]}`);
  assert.deepEqual(stale, [], 'A request header still carries the old prefix.');
});

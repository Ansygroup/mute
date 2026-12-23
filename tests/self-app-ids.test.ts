import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { isSelfApp, selfAppIds } from '../src/shared/app-identity.ts';
import { computerAppRule } from '../src/server/computer-use.ts';
import {
  selfDriveAllows,
  selfDriveRefusal,
  selfDriveRefused,
  selfDriveRefusedLabels,
  selfDriveRefusedName,
} from '../src/shared/self-drive.ts';

const root = new URL('../', import.meta.url).pathname;

test('every id Mute gives itself is blocked from computer use, helper processes too', () => {
  for (const id of selfAppIds) {
    assert.equal(computerAppRule(id).kind, 'blocked', `${id} is not blocked`);
    assert.equal(computerAppRule(`${id}.helper`).kind, 'blocked', `${id}.helper is not blocked`);
    assert.equal(isSelfApp(id.toUpperCase()), true, `${id} is not recognised in another case`);
  }
});

/**
 * The guard, not a case: every app id the code declares has to be one of the ids the block list
 * knows. A rename or a new id that is not listed here fails this test the day it lands, instead of
 * waiting for someone to notice Mute can drive itself.
 */
test('every app id the code declares is in the list the block list uses', async () => {
  // The shapes Mute's ids take: a desktop bundle under `dev.*`, and an app id under the two
  // Namespaces this product owns. A container image reference like `io.containerd.image` is not an
  // App id and would only add noise.
  const idPattern = /\b(?:dev\.[a-z]+\.desktop|io\.(?:mute|n8n)\.[a-z]+)\b/g;
  const found = new Map<string, string>();
  const scan = async (file: string): Promise<void> => {
    const text = await readFile(join(root, file), 'utf8').catch(() => undefined);
    if (!text) return;
    for (const match of text.matchAll(idPattern)) found.set(match[0], file);
  };
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.'))
        continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      // Configuration counts too: a Dockerfile or a Flatpak manifest can carry an id, and neither
      // Has one of the code extensions.
      if (!/\.(ts|tsx|mjs|json|yml|yaml|sh|desktop|service|toml)$/.test(entry.name)) continue;
      const text = await readFile(join(root, path), 'utf8');
      for (const match of text.matchAll(idPattern)) found.set(match[0], path);
    }
  };
  // The whole repository, so a root-level file such as `package.json` or a Dockerfile is scanned
  // Like the source is. `walk` skips `node_modules`, `dist` and dot directories.
  for (const directory of ['src', 'desktop', 'deployment', 'scripts', 'docs', '.github'])
    await walk(directory);
  for (const file of ['package.json', 'Dockerfile', 'compose.yaml', 'docker-compose.yml'])
    await scan(file);
  assert.ok(found.size > 0, 'the scan found no app id at all');
  const unknown = [...found].filter(([id]) => !isSelfApp(id));
  assert.deepEqual(unknown, [], 'these app ids are not in selfAppIds');
});

/**
 * Reverse direction: the same scan with the widest shape, so every `io.x.y` the code mentions is
 * accounted for. A hit that is not an app id has to be named here with the reason it is not one,
 * because an unexplained exception is the first thing someone deletes when this test fails.
 */
const notAppIds: Record<string, string> = {
  // A container image reference in the self-host identity script, not an app bundle.
  'io.containerd.image': 'deployment/self-host/image-identities.mjs: a container image, not an app',
};

test('every io.x.y the code mentions is either an app id or a named exception', async () => {
  const wide = /\bio\.[a-z0-9]+\.[a-z0-9]+\b/g;
  const found = new Set<string>();
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.'))
        continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      if (!/\.(ts|tsx|mjs|json|yml|yaml|sh|desktop|service|toml)$/.test(entry.name)) continue;
      const text = await readFile(join(root, path), 'utf8');
      for (const match of text.matchAll(wide)) found.add(match[0]);
    }
  };
  for (const directory of ['src', 'desktop', 'deployment', 'scripts', 'docs', '.github'])
    await walk(directory);
  const unaccounted = [...found].filter((id) => !isSelfApp(id) && !(id in notAppIds));
  assert.deepEqual(unaccounted, [], 'name these in notAppIds with the reason they are not app ids');
  for (const id of Object.keys(notAppIds))
    assert.equal(found.has(id), true, `${id} is listed as an exception but no longer appears`);
});

/**
 * The boundary of the self-touch the owner approved. Mute may drive its own settings, and the three
 * surfaces that decide what Mute may do are refused inside it. Both halves are asserted here: a test
 * that only asserted the allowance would pass just as well if the block had been lifted everywhere.
 */
test('Mute may drive its own settings, and not the three surfaces that decide what it may do', () => {
  for (const id of selfAppIds)
    assert.equal(computerAppRule(id).kind, 'blocked', `${id} is not blocked`);
  for (const section of [
    'agents',
    'skills',
    'general',
    'notifications',
    'models',
    'voice',
    'memory',
    'connections',
    'about',
  ])
    assert.equal(selfDriveAllows(section), true, `${section} is refused`);
  for (const section of selfDriveRefused) {
    assert.equal(selfDriveAllows(section), false, `${section} is allowed`);
    assert.match(selfDriveRefusal(section), /never changes/);
    assert.equal(selfDriveRefusedName(selfDriveRefusedLabels[section]), section);
  }
  assert.equal(selfDriveAllows(null), false, 'a closed Settings page is not something to drive');
});

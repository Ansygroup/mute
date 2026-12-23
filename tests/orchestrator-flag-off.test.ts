import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { orchestratorEnabled } from '../src/server/orchestrator/flag.ts';

const root = new URL('../', import.meta.url).pathname;

test('only the exact value on enables the orchestrator', () => {
  for (const value of [undefined, '', 'off', '1', 'ON', 'true', 'yes'])
    assert.equal(
      orchestratorEnabled(value === undefined ? {} : { MUTE_ORCHESTRATOR: value }),
      false,
      `${String(value)} enabled the orchestrator`,
    );
  assert.equal(orchestratorEnabled({ MUTE_ORCHESTRATOR: 'on' }), true);
});

/**
 * With the flag off the turn path must be the code it was before: nothing in the runtime or the
 * server imports the orchestrator, so there is no call site to reach. This test fails the moment
 * one appears, which is the deliberate moment the flag has to be reconsidered.
 */
test('nothing on the turn path imports the orchestrator', async () => {
  const directories = ['src/runtime', 'src/server'];
  const importers: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (path.endsWith('src/server/orchestrator')) continue;
        await walk(path);
        continue;
      }
      if (!/\.(ts|tsx|mjs)$/.test(entry.name)) continue;
      const text = await readFile(join(root, path), 'utf8');
      if (/from '[^']*orchestrator\//.test(text) || /orchestrator\/(run|dispatch)\.ts/.test(text))
        importers.push(path);
    }
  };
  await walk('src/runtime');
  await walk('src/server');
  assert.deepEqual(importers, []);
});

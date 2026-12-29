import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createDesktopAnalytics } from '../main/analytics.mjs';
import { removeStaleImages } from '../runtime/index.mjs';

// The guest daemon is Mute's, but an image in it is not automatically
// Mute's to delete. Cleanup once removed every image the manifest did not
// name; these tests pin the ownership rule that replaced that.
test('stale image cleanup removes only manifest-owned repositories', async () => {
  const manifest = {
    images: [
      { name: 'workspace', reference: 'mute-desktop-workspace:experiment', id: 'sha256:keep-w' },
      { name: 'browser', reference: 'mute-desktop-browser:experiment', id: 'sha256:keep-b' },
      { name: 'postgres', reference: 'postgres:17-alpine', id: 'sha256:keep-p' },
    ],
  };
  const tags = {
    'sha256:keep-w': 'mute-desktop-workspace:experiment\n',
    'sha256:old-w': 'mute-desktop-workspace:experiment\n',
    'sha256:foreign': 'someone-elses/tool:latest\n',
    'sha256:untagged': '\n',
  };
  const removed = [];
  const runDocker = async (args) => {
    if (args[0] === 'image' && args[1] === 'ls') return Object.keys(tags).join('\n');
    if (args[0] === 'image' && args[1] === 'inspect') return tags[args.at(-1)] ?? '';
    if (args[0] === 'image' && args[1] === 'rm') {
      removed.push(args.at(-1));
      return '';
    }
    throw new Error(`unexpected docker call: ${args.join(' ')}`);
  };
  const stale = await removeStaleImages(runDocker, async () => '', manifest);
  assert.deepEqual(stale, ['sha256:old-w']);
  assert.deepEqual(removed, ['sha256:old-w']);
});

test('a disabled analytics install creates no persistent identifier', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mute-analytics-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'analytics-id');
  const configuration = createDesktopAnalytics(path, { env: {} });
  assert.deepEqual(await configuration(), { enabled: false, distinctId: '' });
  await assert.rejects(access(path), { code: 'ENOENT' });
});

test('an enabled analytics install still gets a stable identifier', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mute-analytics-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configuration = createDesktopAnalytics(join(root, 'analytics-id'), {
    env: { MUTE_ANALYTICS_ENABLED: 'true' },
  });
  const first = await configuration();
  assert.equal(first.enabled, true);
  assert.match(first.distinctId, /^local:[0-9a-f-]{36}$/);
  assert.equal((await configuration()).distinctId, first.distinctId);
});

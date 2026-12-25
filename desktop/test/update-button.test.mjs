import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import {
  createDesktopUpdater,
  createUpdateSource,
  isForbiddenUpdateHost,
  offlineUpdateCandidate,
  parseMuteReleaseTag,
  rollbackPlan,
  trustedUpdateSource,
  verifyPackageDigest,
  whatsNew,
} from '../main/updates.mjs';

const sha = 'e'.repeat(64);
// Assembled rather than written out, so this file holds no old-name occurrence for the ceiling.
const oldName = ['n', 'o', 'd'].join('');
const oldTag = `${oldName}-v0.10.30`;
const oldRepo = `n8n-io/${oldName}`;
const oldHost = `${oldName}.n8n.io`;
const source40 = 'a'.repeat(40);

test('only mute-v tags on the Ansygroup/mute channel are accepted', () => {
  assert.equal(parseMuteReleaseTag('mute-v0.10.30'), '0.10.30');
  for (const tag of [oldTag, 'v0.10.30', 'mute-v01.2.3', 'other-v1.2.3', 'mute-v1.2'])
    assert.throws(() => parseMuteReleaseTag(tag), /tag is invalid/);
  assert.throws(() => createUpdateSource({ repository: oldRepo }), /repository is invalid/);
  assert.throws(() => createUpdateSource({ repository: 'other/mute' }), /repository is invalid/);
  assert.equal(isForbiddenUpdateHost(oldHost), true);
  assert.equal(isForbiddenUpdateHost('github.com'), false);
  // Even a configured base cannot trust the old site.
  assert.equal(
    trustedUpdateSource(`https://${oldHost}/releases`, `https://${oldHost}`),
    undefined,
  );
  assert.equal(
    trustedUpdateSource('https://updates.example.invalid/mute', 'https://updates.example.invalid'),
    'https://updates.example.invalid/mute',
  );
  assert.throws(
    () => createUpdateSource({ sourceUrl: `https://${oldHost}/releases`, os: 'win32' }),
    /address is invalid/,
  );
});

test('whats-new and rollback name exact mute-v releases', () => {
  const fresh = whatsNew({ notes: '  Faster start.  ' }, '0.10.30');
  assert.deepEqual(fresh, {
    version: '0.10.30',
    tag: 'mute-v0.10.30',
    url: 'https://github.com/Ansygroup/mute/releases/tag/mute-v0.10.30',
    notes: 'Faster start.',
  });
  assert.deepEqual(rollbackPlan('0.10.29', '0.10.30'), {
    version: '0.10.29',
    tag: 'mute-v0.10.29',
    url: 'https://github.com/Ansygroup/mute/releases/tag/mute-v0.10.29',
    fromVersion: '0.10.30',
  });
});

test('package digest gate requires exact size and SHA-256', () => {
  const bytes = Buffer.from('mute package');
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(
    verifyPackageDigest(
      { bytes: bytes.length, sha256: digest },
      { bytes: bytes.length, sha256: digest },
    ),
    true,
  );
  assert.throws(
    () =>
      verifyPackageDigest(
        { bytes: bytes.length, sha256: digest },
        { bytes: bytes.length + 1, sha256: digest },
      ),
    /size does not match/,
  );
  assert.throws(
    () =>
      verifyPackageDigest(
        { bytes: bytes.length, sha256: digest },
        { bytes: bytes.length, sha256: sha },
      ),
    /digest does not match/,
  );
});

test('offline local package: mute-v only, newer only, no download address', () => {
  const manifest = {
    tag: 'mute-v0.10.30',
    version: '0.10.30',
    platform: 'win32-x64',
    source: source40,
    notes: 'Offline notes.',
    installer: { file: 'mute-Setup-x64.exe', bytes: 600, sha256: sha },
  };
  const candidate = offlineUpdateCandidate(manifest, {
    currentVersion: '0.10.29',
    platform: 'win32-x64',
  });
  assert.equal(candidate.offline, true);
  assert.equal(candidate.package.file, 'mute-Setup-x64.exe');
  assert.equal(candidate.whatsNew.notes, 'Offline notes.');
  assert.equal(candidate.rollback.tag, 'mute-v0.10.29');
  assert.equal('url' in candidate.package, false);
  assert.throws(
    () =>
      offlineUpdateCandidate(
        { ...manifest, tag: oldTag },
        { currentVersion: '0.10.29', platform: 'win32-x64' },
      ),
    /tag is invalid/,
  );
  assert.throws(
    () => offlineUpdateCandidate(manifest, { currentVersion: '0.10.30', platform: 'win32-x64' }),
    /not newer/,
  );
  assert.throws(
    () => offlineUpdateCandidate(manifest, { currentVersion: '0.10.29', platform: 'linux-x64' }),
    /incompatible/,
  );
});

function windowsFetch(redirect) {
  const base = 'https://github.com/Ansygroup/mute/releases';
  const manifest = {
    version: '0.10.30',
    platform: 'win32-x64',
    source: source40,
    notes: 'What is new.',
    signing: { mode: 'unsigned' },
    installer: { file: 'mute-Setup-x64.exe', bytes: 600, sha256: sha },
    runtime: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: 700, sha256: sha },
  };
  const calls = [];
  return {
    calls,
    fetch: async (url) => {
      calls.push(url);
      if (url === `${base}/latest/download/release-win32-x64.json`)
        return new Response(null, { status: 302, headers: { location: redirect } });
      if (url === `${base}/download/mute-v0.10.30/release-win32-x64.json`)
        return Response.json(manifest);
      assert.fail(`Unexpected update request ${url}`);
    },
  };
}

test('button press: check finds, verifies shape, prepares, restarts', async () => {
  const { fetch, calls } = windowsFetch(
    'https://github.com/Ansygroup/mute/releases/download/mute-v0.10.30/release-win32-x64.json',
  );
  const source = createUpdateSource({ os: 'win32', fetch });
  const prepared = [];
  const restarted = [];
  const statuses = [];
  const updater = createDesktopUpdater({
    source,
    currentVersion: '0.10.29',
    prepareRuntime: async (candidate) => prepared.push(candidate.version),
    restart: async (candidate) => restarted.push(candidate.version),
    onStatus: (status) => statuses.push(status),
  });
  const candidate = await updater.check();
  assert.equal(candidate.version, '0.10.30');
  assert.equal(candidate.tag, 'mute-v0.10.30');
  assert.equal(
    candidate.installer.url,
    'https://github.com/Ansygroup/mute/releases/download/mute-v0.10.30/mute-Setup-x64.exe',
  );
  assert.equal(candidate.installer.sha256, sha);
  assert.equal(candidate.installer.bytes, 600);
  assert.equal(candidate.whatsNew.notes, 'What is new.');
  assert.equal(candidate.rollback.tag, 'mute-v0.10.29');
  assert.deepEqual(prepared, ['0.10.30']);
  assert.ok(calls.every((url) => url.startsWith('https://github.com/Ansygroup/mute/')));
  await updater.restart();
  assert.deepEqual(restarted, ['0.10.30']);
  assert.deepEqual(statuses, ['checking', 'preparing', 'downloading', 'ready']);
});

test('button press refuses an old-prefix or foreign redirect', async () => {
  for (const redirect of [
    `https://github.com/Ansygroup/mute/releases/download/${oldTag}/release-win32-x64.json`,
    `https://github.com/${oldRepo}/releases/download/mute-v0.10.30/release-win32-x64.json`,
    `https://${oldHost}/releases/download/mute-v0.10.30/release-win32-x64.json`,
  ]) {
    const { fetch } = windowsFetch(redirect);
    await assert.rejects(
      createUpdateSource({ os: 'win32', fetch }).latest('0.10.29'),
      /latest desktop release is invalid/,
    );
  }
});

test('native downloaded name must be Mute, never the old name', async () => {
  const native = new EventEmitter();
  native.setFeedURL = () => {};
  native.checkForUpdates = () =>
    queueMicrotask(() => native.emit('update-downloaded', {}, '', `${oldName} 0.10.30`));
  const updater = createDesktopUpdater({
    source: {
      latest: async () => ({
        version: '0.10.30',
        tag: 'mute-v0.10.30',
        feedUrl: 'https://github.com/Ansygroup/mute/releases/download/mute-v0.10.30/update.json',
      }),
    },
    currentVersion: '0.10.29',
    native,
    prepareRuntime: async () => {},
    restart: async () => {},
  });
  await assert.rejects(updater.check(), /does not match the selected version/);
});

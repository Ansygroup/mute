import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  digestLocalFile,
  executePayloadRollback,
  executePayloadUpdate,
  pickOfflineUpdatePackage,
  recoverInterruptedUpdate,
  updatePayloadState,
} from '../main/update-install.mjs';

const source40 = 'b'.repeat(40);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function fixture(
  t,
  { version = '0.10.30', platform = 'linux-x64', bytes = Buffer.from('mute payload v30') } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'mute-update-complete-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = 'mute-linux-x64.tar.gz';
  await writeFile(join(dir, file), bytes);
  const manifest = {
    tag: `mute-v${version}`,
    version,
    platform,
    source: source40,
    notes: 'Offline notes.',
    update: { file, bytes: bytes.length, sha256: digest(bytes) },
  };
  const manifestPath = join(dir, `release-${platform}.json`);
  await writeFile(manifestPath, JSON.stringify(manifest));
  return { dir, file, bytes, manifest, manifestPath, root: join(dir, 'payload-root') };
}

const picker = (manifestPath) => ({
  showOpenDialog: async (parent, options) => {
    assert.equal(options.properties[0], 'openFile');
    assert.deepEqual(options.filters[0].extensions, ['json']);
    return { canceled: false, filePaths: [manifestPath] };
  },
});

async function pick(t, overrides) {
  const fx = await fixture(t, overrides);
  const candidate = await pickOfflineUpdatePackage({
    dialog: picker(fx.manifestPath),
    currentVersion: '0.10.29',
    platform: 'linux-x64',
  });
  return { fx, candidate };
}

// Seed a live payload the way a previous successful install left it.
async function seedCurrent(root, version) {
  const bytes = Buffer.from(`mute payload ${version}`);
  const file = 'mute-linux-x64.tar.gz';
  await mkdir(join(root, 'current'), { recursive: true });
  await writeFile(join(root, 'current', file), bytes);
  await writeFile(
    join(root, 'current', 'mute-payload.json'),
    JSON.stringify({
      version,
      tag: `mute-v${version}`,
      package: { file, bytes: bytes.length, sha256: digest(bytes) },
      source: source40,
    }),
  );
  await writeFile(
    join(root, 'mute-update-state.json'),
    JSON.stringify({ phase: 'installed', currentVersion: version }),
  );
}

test('picker verifies a local mute-v package by size and SHA-256, fetching nothing', async (t) => {
  const { fx, candidate } = await pick(t);
  assert.equal(candidate.version, '0.10.30');
  assert.equal(candidate.tag, 'mute-v0.10.30');
  assert.equal(candidate.offline, true);
  assert.equal(candidate.packagePath, join(fx.dir, fx.file));
  assert.equal(candidate.rollback.tag, 'mute-v0.10.29');
  const cancelled = await pickOfflineUpdatePackage({
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    currentVersion: '0.10.29',
    platform: 'linux-x64',
  });
  assert.equal(cancelled, undefined);
});

test('picker rejects nod-v, foreign URLs, foreign repository and nod package names', async (t) => {
  const mutations = [
    (m) => ({ ...m, tag: 'nod-v0.10.30' }),
    (m) => ({ ...m, downloadUrl: 'https://nod.n8n.io/releases/mute-linux-x64.tar.gz' }),
    (m) => ({
      ...m,
      downloadUrl: 'https://github.com/n8n-io/nod/releases/download/mute-v0.10.30/x',
    }),
    (m) => ({ ...m, downloadUrl: 'https://example.invalid/mute-v0.10.30/x' }),
    (m) => ({ ...m, repository: 'n8n-io/nod' }),
    (m) => ({ ...m, update: { ...m.update, file: 'nod-linux-x64.tar.gz' } }),
    (m) => ({ ...m, update: { ...m.update, file: '../mute-linux-x64.tar.gz' } }),
  ];
  for (const mutate of mutations) {
    const fx = await fixture(t);
    await writeFile(fx.manifestPath, JSON.stringify(mutate(fx.manifest)));
    await assert.rejects(
      pickOfflineUpdatePackage({
        dialog: picker(fx.manifestPath),
        currentVersion: '0.10.29',
        platform: 'linux-x64',
      }),
      /foreign|tag is invalid|incompatible/,
    );
  }
});

test('picker rejects tampered bytes, wrong size, downgrade, wrong platform, symlinks', async (t) => {
  {
    const fx = await fixture(t);
    await writeFile(join(fx.dir, fx.file), Buffer.from('mute payload v30!')); // size+hash differ
    await assert.rejects(
      pickOfflineUpdatePackage({
        dialog: picker(fx.manifestPath),
        currentVersion: '0.10.29',
        platform: 'linux-x64',
      }),
      /size does not match|digest does not match/,
    );
  }
  {
    const fx = await fixture(t);
    const sameSize = Buffer.from('mute payload v31');
    await writeFile(join(fx.dir, fx.file), sameSize);
    await assert.rejects(
      pickOfflineUpdatePackage({
        dialog: picker(fx.manifestPath),
        currentVersion: '0.10.29',
        platform: 'linux-x64',
      }),
      /digest does not match/,
    );
  }
  {
    const fx = await fixture(t);
    await assert.rejects(
      pickOfflineUpdatePackage({
        dialog: picker(fx.manifestPath),
        currentVersion: '0.10.30',
        platform: 'linux-x64',
      }),
      /not newer/,
    );
    await assert.rejects(
      pickOfflineUpdatePackage({
        dialog: picker(fx.manifestPath),
        currentVersion: '0.10.29',
        platform: 'win32-x64',
      }),
      /incompatible/,
    );
    const link = join(fx.dir, 'link.json');
    await symlink(fx.manifestPath, link);
    await assert.rejects(
      pickOfflineUpdatePackage({
        dialog: picker(link),
        currentVersion: '0.10.29',
        platform: 'linux-x64',
      }),
      /manifest is invalid/,
    );
    await assert.rejects(digestLocalFile(link), /plain local file/);
  }
});

test('install backs up current, swaps in verified payload, records rollback state', async (t) => {
  const { fx, candidate } = await pick(t);
  await seedCurrent(fx.root, '0.10.29');
  const phases = [];
  const result = await executePayloadUpdate({
    root: fx.root,
    candidate,
    packagePath: candidate.packagePath,
    currentVersion: '0.10.29',
    onPhase: (phase) => phases.push(phase),
  });
  assert.deepEqual(result, {
    installed: true,
    rolledBack: false,
    version: '0.10.30',
    previousVersion: '0.10.29',
    backup: 'backup-0.10.29',
  });
  assert.deepEqual(phases, ['installing', 'health-check', 'swapping', 'verifying', 'installed']);
  const marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.30');
  const backupMarker = JSON.parse(
    await readFile(join(fx.root, 'backup-0.10.29', 'mute-payload.json'), 'utf8'),
  );
  assert.equal(backupMarker.version, '0.10.29');
  assert.deepEqual(await updatePayloadState(fx.root), {
    currentVersion: '0.10.30',
    previousVersion: '0.10.29',
    rollbackAvailable: true,
  });
});

test('unhealthy live payload is restored from backup automatically', async (t) => {
  const { fx, candidate } = await pick(t);
  await seedCurrent(fx.root, '0.10.29');
  let checks = 0;
  const result = await executePayloadUpdate({
    root: fx.root,
    candidate,
    packagePath: candidate.packagePath,
    currentVersion: '0.10.29',
    // Staging passes; the live check fails (e.g. payload will not start).
    healthCheck: async (dir, version) => {
      checks++;
      if (dir.endsWith('current') && version === '0.10.30') throw new Error('will not start');
      return true;
    },
  });
  assert.equal(result.installed, false);
  assert.equal(result.rolledBack, true);
  assert.equal(result.version, '0.10.29');
  assert.ok(checks >= 3); // staging, live, restored
  const marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.29');
  assert.equal((await updatePayloadState(fx.root)).currentVersion, '0.10.29');
});

test('install failure before swap leaves current untouched and cleans staging', async (t) => {
  const { fx, candidate } = await pick(t);
  await seedCurrent(fx.root, '0.10.29');
  await assert.rejects(
    executePayloadUpdate({
      root: fx.root,
      candidate,
      packagePath: candidate.packagePath,
      currentVersion: '0.10.29',
      install: async () => {
        throw new Error('extractor exploded');
      },
    }),
    /extractor exploded/,
  );
  const marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.29');
  await assert.rejects(readFile(join(fx.root, '.staging-0.10.30', 'mute-payload.json')), /ENOENT/);
});

test('user rollback swaps back, is undoable, and requires confirmation', async (t) => {
  const { fx, candidate } = await pick(t);
  await seedCurrent(fx.root, '0.10.29');
  await executePayloadUpdate({
    root: fx.root,
    candidate,
    packagePath: candidate.packagePath,
    currentVersion: '0.10.29',
  });
  await assert.rejects(executePayloadRollback({ root: fx.root }), /confirm/);
  const back = await executePayloadRollback({ root: fx.root, confirmed: true });
  assert.deepEqual(back, { rolledBack: true, version: '0.10.29', backup: 'backup-0.10.30' });
  let marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.29');
  const forward = await executePayloadRollback({ root: fx.root, confirmed: true });
  assert.equal(forward.version, '0.10.30');
  marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.30');
});

test('rollback to an unhealthy backup swaps straight back', async (t) => {
  const { fx, candidate } = await pick(t);
  await seedCurrent(fx.root, '0.10.29');
  await executePayloadUpdate({
    root: fx.root,
    candidate,
    packagePath: candidate.packagePath,
    currentVersion: '0.10.29',
  });
  // Corrupt the backup package so the default health check refuses it.
  await writeFile(join(fx.root, 'backup-0.10.29', fx.file), Buffer.from('corrupted backup!'));
  const result = await executePayloadRollback({ root: fx.root, confirmed: true });
  assert.equal(result.rolledBack, false);
  assert.equal(result.version, '0.10.30');
  const marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.30');
});

test('concurrent install is refused by the lock; recovery restores interrupted swap', async (t) => {
  const { fx, candidate } = await pick(t);
  await seedCurrent(fx.root, '0.10.29');
  await writeFile(join(fx.root, '.mute-update.lock'), '');
  await assert.rejects(
    executePayloadUpdate({
      root: fx.root,
      candidate,
      packagePath: candidate.packagePath,
      currentVersion: '0.10.29',
    }),
    /already running/,
  );
  await rm(join(fx.root, '.mute-update.lock'));
  // Simulate a crash after current -> backup, before staging -> current.
  const { rename } = await import('node:fs/promises');
  await rename(join(fx.root, 'current'), join(fx.root, 'backup-0.10.29'));
  await mkdir(join(fx.root, '.staging-0.10.30'));
  await writeFile(
    join(fx.root, 'mute-update-state.json'),
    JSON.stringify({
      phase: 'swapping',
      currentVersion: '0.10.29',
      previousVersion: '0.10.29',
      backup: 'backup-0.10.29',
      pendingVersion: '0.10.30',
    }),
  );
  const recovered = await recoverInterruptedUpdate(fx.root);
  assert.equal(recovered.currentVersion, '0.10.29');
  const marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.29');
  await assert.rejects(readFile(join(fx.root, '.staging-0.10.30', 'x')), /ENOENT/);
});

test('execution re-verifies bytes and refuses downgrade or nod-v candidates', async (t) => {
  const { fx, candidate } = await pick(t);
  await seedCurrent(fx.root, '0.10.29');
  await writeFile(candidate.packagePath, Buffer.from('swapped after picking'));
  await assert.rejects(
    executePayloadUpdate({
      root: fx.root,
      candidate,
      packagePath: candidate.packagePath,
      currentVersion: '0.10.29',
    }),
    /size does not match|digest does not match/,
  );
  await writeFile(candidate.packagePath, fx.bytes);
  await assert.rejects(
    executePayloadUpdate({
      root: fx.root,
      candidate: { ...candidate, tag: 'nod-v0.10.30' },
      packagePath: candidate.packagePath,
      currentVersion: '0.10.29',
    }),
    /tag is invalid/,
  );
  await assert.rejects(
    executePayloadUpdate({
      root: fx.root,
      candidate,
      packagePath: candidate.packagePath,
      currentVersion: '0.10.30',
    }),
    /not newer/,
  );
});

test('first install, health timeout restore, existing backup and tampered state refuse', async (t) => {
  const { fx, candidate } = await pick(t);
  // No current payload yet: install still lands, with no backup to roll to.
  const first = await executePayloadUpdate({
    root: fx.root,
    candidate,
    packagePath: candidate.packagePath,
    currentVersion: '0.10.29',
  });
  assert.equal(first.installed, true);
  assert.equal(first.backup, undefined);
  await assert.rejects(executePayloadRollback({ root: fx.root, confirmed: true }), /no previous/);

  // A health check that never answers times out and restores the backup.
  const next = await fixture(t, { version: '0.10.31', bytes: Buffer.from('mute payload v31') });
  const nextCandidate = await pickOfflineUpdatePackage({
    dialog: picker(next.manifestPath),
    currentVersion: '0.10.30',
    platform: 'linux-x64',
  });
  const timedOut = await executePayloadUpdate({
    root: fx.root,
    candidate: nextCandidate,
    packagePath: nextCandidate.packagePath,
    currentVersion: '0.10.30',
    healthTimeoutMs: 20,
    healthCheck: async (dir, version) =>
      dir.endsWith('current') && version === '0.10.31' ? new Promise(() => {}) : true,
  });
  assert.equal(timedOut.rolledBack, true);
  assert.match(timedOut.error, /timed out/);
  let marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.30');

  // A pre-existing backup for the live version is never overwritten.
  await mkdir(join(fx.root, 'backup-0.10.30'), { recursive: true });
  await assert.rejects(
    executePayloadUpdate({
      root: fx.root,
      candidate: nextCandidate,
      packagePath: nextCandidate.packagePath,
      currentVersion: '0.10.30',
    }),
    /already exists/,
  );

  // Tampered state naming a payload outside the root is refused.
  await writeFile(
    join(fx.root, 'mute-update-state.json'),
    JSON.stringify({
      phase: 'installed',
      currentVersion: '0.10.30',
      previousVersion: '0.10.29',
      backup: '../outside',
    }),
  );
  await assert.rejects(
    executePayloadRollback({ root: fx.root, confirmed: true }),
    /state is invalid/,
  );
  marker = JSON.parse(await readFile(join(fx.root, 'current', 'mute-payload.json'), 'utf8'));
  assert.equal(marker.version, '0.10.30');
});

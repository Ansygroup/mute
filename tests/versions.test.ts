import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  KEEP_VERSIONS,
  appRoot,
  listVersions,
  prepareVersion,
  promoteVersion,
  promotionRefusal,
  pruneVersions,
  readCurrent,
  rollbackVersion,
  type VersionManifest,
} from '../src/server/versions.ts';

// The rules that make a promotion safe: one atomic pointer, a version that cannot be promoted without
// Its numbers, a rollback that is a pointer move, and a stable copy the loop never edits.

const green: VersionManifest['gates'] = {
  build: 'pass',
  tests: 'pass',
  noSkippedRegression: true,
  firstTokenDeltaPercent: 0,
  cardP95DeltaPercent: 0,
  routeCommandEquivalence: true,
  schemaChange: 'none',
  newDependency: false,
  touchesAuthMoneyOrVault: false,
};

async function workspace(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mute-versions-'));
}

async function builtTree(root: string, marker: string): Promise<string> {
  const source = join(root, `build-${marker}`);
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'app.js'), `// ${marker}\n`);
  return source;
}

async function version(root: string, sha: string, gates = green): Promise<void> {
  await prepareVersion(root, { sha, source: await builtTree(root, sha), manifest: { gates } });
}

test('a version is copied in complete and the pointer starts empty', async () => {
  const root = await workspace();
  await version(root, 'abc1234');
  assert.equal(await readCurrent(root), undefined);
  const [entry] = await listVersions(root);
  assert.equal(entry?.sha, 'abc1234');
  assert.equal(await readFile(join(entry!.path, 'app.js'), 'utf8'), '// abc1234\n');
});

test('promotion moves the pointer and leaves the previous version on disk', async () => {
  const root = await workspace();
  await version(root, 'aaa1111');
  await version(root, 'bbb2222');
  const first = await promoteVersion(root, 'aaa1111');
  assert.equal(first.sha, 'aaa1111');
  const second = await promoteVersion(root, 'bbb2222');
  assert.deepEqual(second, { sha: 'bbb2222', previous: 'aaa1111' });
  assert.equal(await readCurrent(root), 'bbb2222');
  const versions = await listVersions(root);
  assert.equal(versions.length, 2);
});

test('a version with no gates is refused, and the pointer does not move', async () => {
  const root = await workspace();
  await version(root, 'aaa1111');
  await promoteVersion(root, 'aaa1111');
  const source = await builtTree(root, 'ccc3333');
  await prepareVersion(root, { sha: 'ccc3333', source });
  await assert.rejects(() => promoteVersion(root, 'ccc3333'), /never measured|no gate results/);
  assert.equal(await readCurrent(root), 'aaa1111');
});

test('each gate refuses on its own, with its own reason', () => {
  const base: VersionManifest = { sha: 'a', createdAt: '2026-12-19T00:00:00Z', gates: green };
  assert.equal(promotionRefusal(base), undefined);
  assert.match(promotionRefusal({ ...base, gates: { ...green, build: 'fail' } }) ?? '', /build/);
  assert.match(promotionRefusal({ ...base, gates: { ...green, tests: 'fail' } }) ?? '', /tests/);
  assert.match(
    promotionRefusal({ ...base, gates: { ...green, noSkippedRegression: false } }) ?? '',
    /skipped/,
  );
  assert.match(
    promotionRefusal({ ...base, gates: { ...green, firstTokenDeltaPercent: 5.1 } }) ?? '',
    /first token/,
  );
  assert.match(
    promotionRefusal({ ...base, gates: { ...green, cardP95DeltaPercent: 9 } }) ?? '',
    /card p95/,
  );
  assert.match(
    promotionRefusal({ ...base, gates: { ...green, routeCommandEquivalence: false } }) ?? '',
    /route without a command/,
  );
  assert.match(
    promotionRefusal({ ...base, gates: { ...green, schemaChange: 'breaking' } }) ?? '',
    /rollback would lose data/,
  );
  assert.equal(
    promotionRefusal(undefined),
    'the version has no manifest, so it was never measured',
  );
});

test('rollback is the pointer going back one version, not a rebuild', async () => {
  const root = await workspace();
  await version(root, 'aaa1111');
  await version(root, 'bbb2222');
  await promoteVersion(root, 'aaa1111');
  await promoteVersion(root, 'bbb2222');
  const back = await rollbackVersion(root);
  assert.deepEqual(back, { sha: 'aaa1111', from: 'bbb2222' });
  assert.equal(await readCurrent(root), 'aaa1111');
  // Both trees are still there, untouched: the rollback moved a pointer.
  const versions = await listVersions(root);
  assert.equal(versions.length, 2);
  assert.equal(await readFile(join(versions[0]!.path, 'app.js'), 'utf8'), '// aaa1111\n');
});

test('the newest five stay and the pointer is never pruned', async () => {
  const root = await workspace();
  const shas = ['aaa1111', 'bbb2222', 'ccc3333', 'ddd4444', 'eee5555', 'fff6666', 'a1b2c3d'];
  for (const sha of shas) await version(root, sha);
  await promoteVersion(root, 'aaa1111');
  const removed = await pruneVersions(root, KEEP_VERSIONS);
  // The newest five stay, and the version the pointer is on stays even though it is older: a
  // Rollback target that was just deleted is not a rollback.
  assert.deepEqual(removed, ['bbb2222']);
  const left = (await readdir(join(root, 'versions'))).sort();
  assert.deepEqual(left, ['a1b2c3d', 'aaa1111', 'ccc3333', 'ddd4444', 'eee5555', 'fff6666']);
  assert.equal(await readCurrent(root), 'aaa1111');
});

test('a directory name that is not a sha is refused before anything is written', async () => {
  const root = await workspace();
  await assert.rejects(() => prepareVersion(root, { sha: '../escape', source: root }), /not one/);
  await assert.rejects(() => promoteVersion(root, 'not-a-sha'), /not one/);
});

test('the app runs from the version the pointer names, and the tree when it names nothing', async () => {
  const root = await workspace();
  assert.deepEqual(await appRoot(root), { root });
  await version(root, 'aaa1111');
  await promoteVersion(root, 'aaa1111');
  const resolved = await appRoot(root);
  assert.equal(resolved.version, 'aaa1111');
  assert.match(resolved.root, /versions[/\\]aaa1111$/);
});

test('a pointer that names a missing version is an error, not a quiet fallback to the tree', async () => {
  const root = await workspace();
  await version(root, 'aaa1111');
  await promoteVersion(root, 'aaa1111');
  const { rm } = await import('node:fs/promises');
  await rm(join(root, 'versions', 'aaa1111'), { recursive: true, force: true });
  await assert.rejects(() => appRoot(root), /the install is broken, not empty/);
});

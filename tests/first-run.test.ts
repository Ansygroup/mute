import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bootstrapLocalFiles,
  dockerLine,
  dockerInstalled,
  dockerPreflight,
  dockerReason,
  nodeMinimum,
  nodeTooOld,
} from '../scripts/first-run.ts';

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

test('a first run finds .env and its data folder before anything can fail', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-first-run-'));
  await writeFile(join(root, '.env.example'), 'MUTE_PORT=4310\n');
  const result = await bootstrapLocalFiles(root);
  assert.equal(result.createdEnv, true);
  assert.equal(await readFile(join(root, '.env'), 'utf8'), 'MUTE_PORT=4310\n');
  assert.equal((await stat(join(root, '.local', 'workspaces'))).isDirectory(), true);
});

test('an existing .env is never overwritten by the example', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-first-run-'));
  await writeFile(join(root, '.env.example'), 'MUTE_PORT=4310\n');
  await writeFile(join(root, '.env'), 'MUTE_PORT=5000\n');
  const result = await bootstrapLocalFiles(root);
  assert.equal(result.createdEnv, false);
  assert.equal(await readFile(join(root, '.env'), 'utf8'), 'MUTE_PORT=5000\n');
});

test('a missing .env.example leaves the run without inventing one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-first-run-'));
  const result = await bootstrapLocalFiles(root);
  assert.equal(result.createdEnv, false);
  assert.equal(await exists(join(root, '.env')), false);
  assert.equal(await exists(join(root, '.local')), true);
});

test('Docker that is not installed, not running and not permitted say three different things', () => {
  assert.match(dockerReason('ENOENT'), /not installed/);
  assert.match(dockerReason(1), /installed but not running/);
  assert.match(dockerReason('EACCES'), /cannot open the Docker socket/);
  assert.match(dockerReason(undefined, 'Cannot connect to the Docker daemon'), /not running/);
});

test('a Docker that never answers reaches the user as the shared line, never a raw spawn error', async () => {
  for (const code of ['ENOENT', 'EACCES', 1] as const) {
    const run = ((_file: string, _args: string[], callback: (error: unknown) => void) =>
      callback(Object.assign(new Error(`spawn docker ${String(code)}`), { code }))) as never;
    await assert.rejects(dockerPreflight(run), (error: Error) => {
      assert.ok(error.message.startsWith(dockerLine), error.message);
      assert.match(error.message, /https:\/\/docs\.docker\.com\/get-docker\//);
      assert.doesNotMatch(error.message, /spawn docker/);
      return true;
    });
  }
});

test('a Docker that answers reports its CPUs and memory', async () => {
  const run = ((
    _file: string,
    args: string[],
    callback: (error: unknown, stdout: string) => void,
  ) => callback(undefined, args.includes('{{.NCPU}}') ? '6\n' : '8589934592\n')) as never;
  assert.deepEqual(await dockerPreflight(run), { cpus: 6, memory: 8589934592 });
});

test('a Docker that answers with no CPU count is a failure, not a zero', async () => {
  const run = ((
    _file: string,
    _args: string[],
    callback: (error: unknown, stdout: string) => void,
  ) => callback(undefined, '\n')) as never;
  await assert.rejects(dockerPreflight(run), (error: Error) =>
    error.message.startsWith(dockerLine),
  );
});

test('a machine with no Docker binary is told to install it, not to fix a socket', async () => {
  const run = ((_file: string, _args: string[], callback: (error: unknown) => void) =>
    callback(Object.assign(new Error('spawn docker EACCES'), { code: 'EACCES' }))) as never;
  await assert.rejects(
    dockerPreflight(run, async () => false),
    (error: Error) => {
      assert.match(error.message, /Docker is not installed on this machine\./);
      assert.doesNotMatch(error.message, /socket/);
      return true;
    },
  );
});

test('an installed Docker that refuses the socket keeps the socket sentence', async () => {
  const run = ((_file: string, _args: string[], callback: (error: unknown) => void) =>
    callback(Object.assign(new Error('spawn docker EACCES'), { code: 'EACCES' }))) as never;
  await assert.rejects(
    dockerPreflight(run, async () => true),
    (error: Error) => {
      assert.match(error.message, /cannot open the Docker socket/);
      return true;
    },
  );
});

test('dockerInstalled reads the binary off PATH and nothing else', async () => {
  const found = await dockerInstalled(
    '/nowhere/docker',
    ['docker'],
    async (candidate) => candidate === '/nowhere/docker/docker',
  );
  assert.equal(found, true);
  const missing = await dockerInstalled('/nowhere', ['docker'], async () => false);
  assert.equal(missing, false);
  assert.equal(await dockerInstalled('', ['docker'], async () => true), false);
});

test('a Node too old for Mute names the version this machine has and where a newer one comes from', () => {
  const line = nodeTooOld('20.11.1') ?? '';
  assert.match(line, /24\.21\.0 or newer/);
  assert.match(line, /20\.11\.1/);
  assert.match(line, /https:\/\/nodejs\.org\/en\/download/);
  assert.match(line, /pnpm start again/);
});

test('the floor and anything above it runs', () => {
  for (const version of ['24.21.0', 'v24.21.0', '24.22.3', '25.0.0', '100.0.0'])
    assert.equal(nodeTooOld(version), undefined, version);
});

test('a minor below the floor is too old inside the same major', () => {
  assert.match(nodeTooOld('24.9.0') ?? '', /24\.9\.0/);
  assert.match(nodeTooOld('23.99.99') ?? '', /23\.99\.99/);
});

test('a version that cannot be read does not refuse the machine', () => {
  assert.equal(nodeTooOld(''), undefined);
  assert.equal(nodeTooOld('not-a-version'), undefined);
});

test('the floor the start script enforces is the one package.json declares', async () => {
  const manifest = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8'));
  assert.equal(manifest.engines.node, `>=${nodeMinimum}`);
});

// Detach batch D: model caches move to the current home directory without a second download,
// workspace output lands under the current name, and the local PostgreSQL identity is the
// current name on a fresh install while an existing volume keeps the identity it was created
// with. The legacy name appears here on purpose: these tests pin the fallback that reads it.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ensureCachedFile, modelDirectories } from '../src/providers/model-cache.ts';
import {
  createLocalModel,
  legacyLocalModelDirectory,
  localModelDirectory,
} from '../src/providers/local-model/install.ts';
import {
  legacyModelDirectory as legacyTranslateDirectory,
  modelDirectory as translateDirectory,
} from '../src/providers/local-translate/models.ts';
import {
  legacyModelDirectory as legacyVoiceDirectory,
  modelDirectory as voiceDirectory,
} from '../src/providers/local-tts/models.ts';
import {
  integrationDatabaseUrl,
  localDatabaseEnvironment,
  prepareLocalDatabase,
  rotateLocalDatabase,
} from '../scripts/local-database.ts';

const syntheticPassword = 'a'.repeat(43);

async function scratch() {
  return mkdtemp(join(tmpdir(), 'detach-batch-d-'));
}

async function exists(path: string) {
  return stat(path).then(
    () => true,
    () => false,
  );
}

test('model directories default to the current name with a read-only legacy sibling', () => {
  const directories = modelDirectories(undefined, ['models', 'local-voice'], '/home/synthetic');
  assert.equal(directories.directory, '/home/synthetic/.mute/models/local-voice');
  assert.equal(directories.legacyDirectory, '/home/synthetic/.nod/models/local-voice');
  const configured = modelDirectories(' /elsewhere/models ', ['models'], '/home/synthetic');
  assert.equal(configured.directory, '/elsewhere/models');
  assert.equal(configured.legacyDirectory, undefined);
});

test('each model cache defaults to the current name and keeps its legacy fallback', () => {
  const saved = {
    MUTE_LOCAL_MODEL_DIR: process.env.MUTE_LOCAL_MODEL_DIR,
    MUTE_LOCAL_VOICE_DIR: process.env.MUTE_LOCAL_VOICE_DIR,
    MUTE_LOCAL_TRANSLATE_DIR: process.env.MUTE_LOCAL_TRANSLATE_DIR,
  };
  try {
    delete process.env.MUTE_LOCAL_MODEL_DIR;
    delete process.env.MUTE_LOCAL_VOICE_DIR;
    delete process.env.MUTE_LOCAL_TRANSLATE_DIR;
    assert.ok(localModelDirectory({}).endsWith(join('.mute', 'local-model')));
    assert.ok(legacyLocalModelDirectory({})?.endsWith(join('.nod', 'local-model')));
    assert.ok(voiceDirectory().endsWith(join('.mute', 'models', 'local-voice')));
    assert.ok(legacyVoiceDirectory()?.endsWith(join('.nod', 'models', 'local-voice')));
    assert.ok(translateDirectory().endsWith(join('.mute', 'models', 'local-translate')));
    assert.ok(legacyTranslateDirectory()?.endsWith(join('.nod', 'models', 'local-translate')));
    process.env.MUTE_LOCAL_VOICE_DIR = '/configured/voice';
    assert.equal(voiceDirectory(), '/configured/voice');
    assert.equal(legacyVoiceDirectory(), undefined);
    const configured = { MUTE_LOCAL_MODEL_DIR: '/configured/model' };
    assert.equal(localModelDirectory(configured), '/configured/model');
    assert.equal(legacyLocalModelDirectory(configured), undefined);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('a verified legacy model file is copied across, never downloaded or deleted', async () => {
  const root = await scratch();
  const content = Buffer.from('synthetic model bytes');
  const pinned = {
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
  const legacy = join(root, 'legacy', 'model.bin');
  const target = join(root, 'current', 'model.bin');
  await mkdir(join(root, 'legacy'), { recursive: true });
  await writeFile(legacy, content);
  const outcome = await ensureCachedFile({
    target,
    legacy,
    ...pinned,
    download: async () => {
      throw new Error('must not download');
    },
  });
  assert.equal(outcome, 'migrated');
  assert.deepEqual(await readFile(target), content);
  assert.deepEqual(await readFile(legacy), content);

  const again = await ensureCachedFile({
    target,
    legacy,
    ...pinned,
    download: async () => {
      throw new Error('must not download');
    },
  });
  assert.equal(again, 'present');
});

test('an invalid legacy model file is left alone and the download lands at the new path', async () => {
  const root = await scratch();
  const content = Buffer.from('synthetic model bytes');
  const pinned = {
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
  const legacy = join(root, 'legacy.bin');
  const target = join(root, 'current', 'model.bin');
  await writeFile(legacy, 'damaged legacy bytes!');
  await mkdir(join(root, 'current'), { recursive: true });
  await writeFile(target, 'damaged current bytes');
  const outcome = await ensureCachedFile({
    target,
    legacy,
    ...pinned,
    download: async (path) => {
      await mkdir(join(root, 'current'), { recursive: true });
      await writeFile(path, content);
    },
  });
  assert.equal(outcome, 'downloaded');
  assert.deepEqual(await readFile(target), content);
  assert.equal(await readFile(legacy, 'utf8'), 'damaged legacy bytes!');
});

test('an existing local model install migrates once and uninstall does not resurrect it', async () => {
  const root = await scratch();
  const legacy = join(root, 'legacy');
  const directory = join(root, 'current');
  await mkdir(join(legacy, 'server'), { recursive: true });
  await mkdir(join(legacy, 'models'), { recursive: true });
  await writeFile(join(legacy, 'server', 'llama-server'), 'synthetic server');
  await writeFile(
    join(legacy, 'models', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'),
    'synthetic model',
  );
  await writeFile(join(legacy, 'manifest.json'), '{"version":1,"files":{}}');
  const fetches: string[] = [];
  const model = createLocalModel({
    directory,
    legacyDirectory: legacy,
    enabled: true,
    platform: 'linux',
    arch: 'x64',
    totalMemoryBytes: 32 * 1024 ** 3,
    freeSpace: async () => 100 * 1024 ** 3,
    readyTimeoutMs: 1_000,
    fetch: (async (url: string) => {
      fetches.push(String(url));
      throw new Error('synthetic offline');
    }) as typeof fetch,
  });
  const status = await model.prepare();
  // The synthetic server binary cannot run, but the install was copied, not downloaded.
  assert.equal(status.state, 'failed');
  assert.ok(fetches.every((url) => url.includes('127.0.0.1')));
  assert.equal(
    await readFile(join(directory, 'server', 'llama-server'), 'utf8'),
    'synthetic server',
  );
  assert.equal(
    await readFile(join(directory, 'models', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'), 'utf8'),
    'synthetic model',
  );
  assert.equal(await exists(join(directory, 'legacy-migration.json')), true);
  assert.equal(await readFile(join(legacy, 'server', 'llama-server'), 'utf8'), 'synthetic server');

  await model.uninstall();
  assert.equal(await exists(join(directory, 'models')), false);
  assert.equal(await exists(join(legacy, 'models')), true);
  fetches.length = 0;
  const after = await model.prepare();
  assert.equal(after.state, 'failed');
  assert.ok(fetches.some((url) => !url.includes('127.0.0.1')));
  assert.equal(
    await exists(join(directory, 'models', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf')),
    false,
  );
});

async function databaseDirectory(env: string) {
  const directory = await scratch();
  await writeFile(join(directory, '.env'), env, { mode: 0o600 });
  return directory;
}

test('a fresh local database install gets the current identity', async () => {
  const directory = await databaseDirectory('DATABASE_URL=\nMUTE_POSTGRES_PASSWORD=\n');
  const database = await prepareLocalDatabase(directory, {});
  assert.equal(database.identity, 'mute');
  assert.match(database.databaseUrl, /^postgresql:\/\/mute:[^@]+@127\.0\.0\.1:54329\/mute$/);
  const saved = await readFile(join(directory, '.env'), 'utf8');
  assert.match(saved, /^MUTE_POSTGRES_USER=mute$/m);
  assert.match(saved, /^MUTE_POSTGRES_DB=mute$/m);
  const environment = localDatabaseEnvironment(database, {});
  assert.equal(environment.MUTE_POSTGRES_USER, 'mute');
  assert.equal(environment.MUTE_POSTGRES_DB, 'mute');
});

test('an existing local database volume keeps its legacy identity', async () => {
  const url = `postgresql://nod:${syntheticPassword}@127.0.0.1:54329/nod`;
  const directory = await databaseDirectory(
    `DATABASE_URL=${url}\nMUTE_POSTGRES_PASSWORD=${syntheticPassword}\n`,
  );
  const database = await prepareLocalDatabase(directory, {});
  assert.equal(database.identity, 'nod');
  assert.equal(database.databaseUrl, url);
  const saved = await readFile(join(directory, '.env'), 'utf8');
  assert.match(saved, /^MUTE_POSTGRES_USER=nod$/m);
  assert.match(saved, /^MUTE_POSTGRES_DB=nod$/m);
});

test('a saved password with no identity recorded is an existing install', async () => {
  const directory = await databaseDirectory(
    `DATABASE_URL=\nMUTE_POSTGRES_PASSWORD=${syntheticPassword}\n`,
  );
  const database = await prepareLocalDatabase(directory, {});
  assert.equal(database.identity, 'nod');
});

test('a half-finished identity rename is refused before it can break the volume', async () => {
  const mismatch = await databaseDirectory(
    `DATABASE_URL=postgresql://nod:${syntheticPassword}@127.0.0.1:54329/nod\n` +
      `MUTE_POSTGRES_PASSWORD=${syntheticPassword}\nMUTE_POSTGRES_USER=mute\nMUTE_POSTGRES_DB=mute\n`,
  );
  await assert.rejects(() => prepareLocalDatabase(mismatch, {}), /does not match DATABASE_URL/);
  const half = await databaseDirectory('DATABASE_URL=\nMUTE_POSTGRES_USER=mute\n');
  await assert.rejects(() => prepareLocalDatabase(half, {}), /same local database identity/);
});

test('password rotation names the identity the volume actually holds', async () => {
  for (const identity of ['mute', 'nod'] as const) {
    const url = `postgresql://${identity}:${syntheticPassword}@127.0.0.1:54329/${identity}`;
    const directory = await databaseDirectory(
      `DATABASE_URL=${url}\nMUTE_POSTGRES_PASSWORD=${syntheticPassword}\n`,
    );
    const database = await prepareLocalDatabase(directory, {});
    let captured: { args: string[]; input: string } | undefined;
    await rotateLocalDatabase(database, {
      environment: {},
      run: async (_command, args, options) => {
        captured = { args, input: options.input };
      },
    });
    assert.ok(captured?.args.includes(`--username=${identity}`));
    assert.ok(captured?.input.includes(`ALTER ROLE ${identity} WITH PASSWORD`));
  }
});

test('integration database URLs accept both identities on the local port', async () => {
  for (const identity of ['mute', 'nod']) {
    const url = `postgresql://${identity}:${syntheticPassword}@127.0.0.1:54329/${identity}`;
    const directory = await databaseDirectory(`DATABASE_URL=${url}\n`);
    assert.equal(await integrationDatabaseUrl(directory, {}), url);
  }
});

test('the self-host bundle and compose files name the current images and identity', async () => {
  const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
  const bundle = await read('deployment/self-host/bundle.mjs');
  assert.ok(bundle.includes('mute-${service}:${tag}'));
  assert.ok(bundle.includes('mute-${service}:bundle-'));
  assert.ok(!bundle.includes('nod-${service}'));
  const selfHost = await read('deployment/self-host/compose.yaml');
  assert.ok(selfHost.includes('image: mute-server:'));
  assert.ok(selfHost.includes('POSTGRES_USER: ${MUTE_POSTGRES_USER:-nod}'));
  assert.ok(selfHost.includes('POSTGRES_DB: ${MUTE_POSTGRES_DB:-nod}'));
  assert.ok(selfHost.includes('${MUTE_POSTGRES_USER:-nod}:'));
  assert.ok(selfHost.includes('pg_isready -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'));
  const local = await read('compose.yaml');
  assert.ok(local.includes('POSTGRES_USER: ${MUTE_POSTGRES_USER:-nod}'));
  assert.ok(local.includes('pg_isready -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'));
  const setup = await read('deployment/self-host/setup.sh');
  assert.ok(setup.includes('MUTE_POSTGRES_USER=mute'));
  assert.ok(setup.includes('MUTE_POSTGRES_DB=mute'));
  for (const script of ['deployment/self-host/backup.sh', 'deployment/self-host/restore.sh']) {
    const text = await read(script);
    assert.ok(text.includes('"$POSTGRES_USER"'));
    assert.ok(text.includes('"$POSTGRES_DB"'));
    assert.ok(!/-U nod\b/.test(text));
  }
  const evals = await read('evals/src/environment.ts');
  assert.ok(evals.includes("'POSTGRES_USER=mute'"));
  assert.ok(evals.includes('postgres://nod:'));
  for (const producer of ['src/providers/pi/context-output.ts', 'src/providers/pi/sandbox.ts']) {
    const text = await read(producer);
    assert.ok(text.includes('.mute/outputs'));
    assert.ok(!text.includes('.nod/outputs'));
  }
});

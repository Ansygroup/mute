import '../src/server/env.ts';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import {
  localDatabaseEnvironment,
  prepareLocalDirectories,
  rotateLocalDatabase,
  verifyLocalDatabase,
  withLocalDatabase,
} from './local-database.ts';
import { bootstrapLocalFiles, dockerPreflight, nodeTooOld } from './first-run.ts';
import { formatMemoryLimit, hostMemoryLimit, parseMemoryLimit } from './host-limits.ts';
import { sourceAnalyticsVersion } from './source-version.ts';
import { healthFromEnvironment, supervise } from './supervise.mjs';

const repository = fileURLToPath(new URL('..', import.meta.url));
// Run the version the pointer names, not whatever the tree happens to contain. A pointer that names a
// Missing version is a broken install and says so; an empty pointer is a developer checkout and runs
// The tree, which is what this script has always done.
const { appRoot } = await import('../src/server/versions.ts');
const where = await appRoot(repository);
if (where.version) console.log(`running version ${where.version} from ${where.root}`);
process.chdir(where.root);
const production = process.argv.includes('--production');
const quoteWindowsArg = (value) =>
  /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(value)
    ? value
    : `"${String(value).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
const launch = (command, args, options) =>
  process.platform === 'win32'
    ? spawn([command, ...args].map(quoteWindowsArg).join(' '), { ...options, shell: true })
    : spawn(command, args, options);
const run = (command, args, env = process.env) =>
  new Promise((resolve, reject) => {
    const child = launch(command, args, { stdio: 'inherit', env });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} failed (${code}).`)),
    );
  });
try {
  const unsupportedNode = nodeTooOld(process.versions.node);
  if (unsupportedNode) throw new Error(unsupportedNode);
  // The user should find `.env` and his data folder even when the install below does not finish.
  // Docker has to answer here, before a build starts, instead of surfacing as a raw spawn error.
  const firstRun = await bootstrapLocalFiles(process.cwd());
  if (firstRun.createdEnv) console.log('\nCreated .env from .env.example. Edit it any time.\n');
  const docker = await dockerPreflight();
  const [wanted, installed] = await Promise.all([
    readFile('pnpm-lock.yaml', 'utf8'),
    readFile('node_modules/.pnpm/lock.yaml', 'utf8').catch(() => ''),
  ]);
  if (wanted !== installed) await run('pnpm', ['install', '--frozen-lockfile', '--prod=false']);
  if (production) await run('pnpm', ['run', 'build']);
  const dockerCpus = docker.cpus;
  const dockerMemory = docker.memory;
  const { environment, settings } = await withLocalDatabase(process.cwd(), async (database) => {
    const settings = parseEnv(await readFile('.env', 'utf8'));
    const cpuLimit = (name, fallback) => {
      const requested = Number(process.env[name] ?? settings[name] ?? fallback);
      if (!Number.isFinite(requested) || requested < 0.01)
        throw new Error(`${name} must be at least 0.01 CPUs.`);
      return String(Math.min(requested, dockerCpus));
    };
    const memoryLimit = (name, fallback) =>
      formatMemoryLimit(
        hostMemoryLimit(
          parseMemoryLimit(process.env[name] ?? settings[name] ?? fallback),
          dockerMemory,
        ),
      );
    const appVersion = await sourceAnalyticsVersion(
      process.cwd(),
      production,
      process.env.MUTE_APP_VERSION,
      settings.MUTE_APP_VERSION,
    );
    const environment = {
      ...localDatabaseEnvironment(database),
      MUTE_BROWSER_CPUS: cpuLimit('MUTE_BROWSER_CPUS', 6),
      MUTE_WORKSPACE_CPUS: cpuLimit('MUTE_WORKSPACE_CPUS', 4),
      MUTE_BROWSER_MEMORY: memoryLimit('MUTE_BROWSER_MEMORY', '8g'),
      MUTE_WORKSPACE_MEMORY: memoryLimit('MUTE_WORKSPACE_MEMORY', '8g'),
      MUTE_DATA_ROOT: resolve(process.env.MUTE_DATA_ROOT || settings.MUTE_DATA_ROOT || '.local'),
      ...(appVersion !== undefined ? { MUTE_APP_VERSION: appVersion } : {}),
    };
    await prepareLocalDirectories(environment.MUTE_DATA_ROOT);
    await run('docker', ['compose', 'up', '-d', '--wait', 'postgres'], environment);
    await rotateLocalDatabase(database, { environment });
    await verifyLocalDatabase(database);
    await run(
      'docker',
      ['compose', 'up', '-d', '--build', '--wait', '--remove-orphans'],
      environment,
    );
    return { environment, settings };
  });
  console.log('\nMute is starting. Open the link it prints when it is ready.\n');
  const supervisor = supervise({
    command: 'pnpm',
    args: ['exec', 'tsx', ...(production ? [] : ['watch']), 'src/server/index.ts'],
    env: { ...environment, NODE_ENV: production ? 'production' : 'development' },
    health: healthFromEnvironment({ ...settings, ...environment }),
    log: (line) => console.log(line),
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void supervisor.stop());
  const outcome = await supervisor.done;
  process.exit(outcome.reason === 'stopped' ? 0 : 1);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

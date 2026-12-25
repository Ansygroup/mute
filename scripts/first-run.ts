/**
 * What a first run needs before anything else: the two files the user will look for, and a
 * Docker that answers. Both run before `pnpm install`, because a user whose install failed
 * should still find `.env` and his data folder, and because a raw `spawn docker EACCES`
 * tells him nothing he can act on.
 */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';

export const dockerHelpUrl = 'https://docs.docker.com/get-docker/';

/** The one sentence every Docker failure starts with, so the next step is always the same. */
export const dockerLine =
  'Mute needs Docker running. Install Docker Desktop and start it, then run pnpm start again.';

/**
 * The specific reason under the shared line. A missing binary, a daemon that is not up and a
 * socket this user may not open are three different fixes, so the user is told which one he has.
 */
export function dockerReason(code: unknown, message = ''): string {
  if (code === 'ENOENT') return 'Docker is not installed on this machine.';
  if (code === 'EACCES' || /permission denied/i.test(message))
    return 'This user cannot open the Docker socket. Add it to the docker group, or start Docker Desktop as this user.';
  if (code === 1 || /cannot connect|is the docker daemon running/i.test(message))
    return 'Docker is installed but not running. Start Docker Desktop and wait until it says Running.';
  return 'Docker did not answer.';
}

/**
 * Whether this machine has a Docker to talk to at all. A machine without the binary reports the
 * same `EACCES` a closed socket does, so the code alone sends the user to the wrong fix: he is told
 * to open a socket instead of installing Docker. The binary is looked for before the error is read.
 */
export async function dockerInstalled(
  path = process.env.PATH ?? '',
  names: readonly string[] = process.platform === 'win32' ? ['docker.exe'] : ['docker'],
  executable: (candidate: string) => Promise<boolean> = (candidate) =>
    access(candidate, constants.X_OK).then(
      () => true,
      () => false,
    ),
): Promise<boolean> {
  for (const entry of path.split(delimiter)) {
    if (!entry) continue;
    for (const name of names) if (await executable(join(entry, name))) return true;
  }
  return false;
}

/**
 * `.env` and the data folder, made before anything can fail. An existing `.env` is never
 * touched: the user's own settings outrank the example file.
 */
export async function bootstrapLocalFiles(
  root: string,
  exists: (path: string) => Promise<boolean> = (path) =>
    stat(path).then(
      () => true,
      () => false,
    ),
) {
  const envPath = join(root, '.env');
  const example = join(root, '.env.example');
  let createdEnv = false;
  if (!(await exists(envPath)) && (await exists(example))) {
    await copyFile(example, envPath);
    createdEnv = true;
  }
  const dataRoot = join(root, '.local');
  await mkdir(join(dataRoot, 'workspaces'), { recursive: true, mode: 0o755 });
  return { envPath, createdEnv, dataRoot };
}

/**
 * Docker has to answer before a build starts. Returns the CPU count the daemon reports, or
 * throws the sentence above with the reason under it.
 */
export async function dockerPreflight(
  run: (
    file: string,
    args: string[],
    callback: (error: NodeJS.ErrnoException | null, stdout: string) => void,
  ) => unknown = execFile as never,
  installed: () => Promise<boolean> = dockerInstalled,
): Promise<{ cpus: number; memory: number }> {
  const info = (format: string) =>
    new Promise<string>((resolve, reject) => {
      run('docker', ['info', '--format', format], (error, stdout) =>
        error ? reject(error) : resolve(String(stdout).trim()),
      );
    });
  try {
    const cpus = Number(await info('{{.NCPU}}'));
    if (!Number.isInteger(cpus) || cpus < 1)
      throw Object.assign(new Error('Docker did not report a usable CPU count.'), {
        code: 'empty',
      });
    const memory = Number(await info('{{.MemTotal}}').catch(() => ''));
    return { cpus, memory: Number.isFinite(memory) ? memory : 0 };
  } catch (error) {
    const failure = error as NodeJS.ErrnoException;
    const message = String(failure?.message ?? '');
    const spawnFailure = failure?.code === 'ENOENT' || failure?.code === 'EACCES';
    const reason =
      spawnFailure && !(await installed())
        ? dockerReason('ENOENT')
        : dockerReason(failure?.code, message);
    throw Object.assign(new Error(`${dockerLine}\n${reason}\n${dockerHelpUrl}`), { reason });
  }
}

export const nodeHelpUrl = 'https://nodejs.org/en/download';

/** The Node.js floor `package.json` declares, named once so the sentence and the check cannot drift. */
export const nodeMinimum = '24.21.0';

/**
 * The line a Node too old for Mute prints. `pnpm start` used to say only "Use Node.js 24.21.0 or
 * newer.", which leaves the person to work out which Node they are on and where another one comes
 * from; the install docs already tell them to install a newer Node.js and run `pnpm start` again.
 * Undefined means this Node can run Mute, or that the version could not be read, which is not a
 * reason to refuse a machine that is probably fine.
 */
export function nodeTooOld(version: string, minimum = nodeMinimum): string | undefined {
  const parts = (value: string) => {
    const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(value.trim());
    return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : undefined;
  };
  const found = parts(version);
  const floor = parts(minimum);
  if (!found || !floor) return undefined;
  const order = (left: number[], right: number[]) => {
    for (let index = 0; index < 3; index += 1)
      if (left[index] !== right[index]) return left[index] - right[index];
    return 0;
  };
  if (order(found, floor) >= 0) return undefined;
  return `Mute needs Node.js ${minimum} or newer. This machine has ${version.trim()}: install a newer Node.js from ${nodeHelpUrl}, then run pnpm start again.`;
}

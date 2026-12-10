/**
 * What a first run needs before anything else: the two files the user will look for, and a
 * Docker that answers. Both run before `pnpm install`, because a user whose install failed
 * should still find `.env` and his data folder, and because a raw `spawn docker EACCES`
 * tells him nothing he can act on.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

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
    const reason = dockerReason(failure?.code, String(failure?.message ?? ''));
    throw Object.assign(new Error(`${dockerLine}\n${reason}\n${dockerHelpUrl}`), { reason });
  }
}

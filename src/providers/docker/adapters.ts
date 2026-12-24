import { spawn } from 'node:child_process';
import { join } from 'node:path';
import {
  createTaskContainers,
  startTaskContainerSweep,
  type DockerRun,
} from './task-containers.ts';
import { createDockerWorkspace } from './index.ts';
import type { WorkspaceCommandLauncher } from './command.ts';
import {
  defaultTaskCpus,
  defaultTaskMemory,
  sharedContainerName,
} from '../../shared/container-per-task.ts';
import type { Workspace } from '../../ports/computer.ts';

export const dockerRun: DockerRun = (args) =>
  new Promise((resolve) => {
    const child = spawn('docker', args, { shell: false });
    const out: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    child.on('error', () =>
      resolve({ stdout: '', stderr: 'docker could not be started', exitCode: 1 }),
    );
    child.on('close', (code) =>
      resolve({
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(errors).toString('utf8'),
        exitCode: code ?? 1,
      }),
    );
  });

export function taskContainerAdapters(
  env: Record<string, string | undefined>,
  root: string,
  run: DockerRun,
): {
  containers?: ReturnType<typeof createTaskContainers>;
  taskDefaults?: {
    image: string;
    toolsVolume: string;
    networkName: string;
    memory: string;
    cpus: string;
  };
} {
  if (Object.keys(env).length === 0)
    throw new Error(
      'Task containers need the environment the process started with; an empty env would use the default image, volume and network names instead of this deployment\u2019s.',
    );
  if (env.MUTE_TASK_CONTAINERS === 'off') return {};
  const image = env.WORKSPACE_IMAGE || 'mute-local-workspace';
  const toolsVolume = env.WORKSPACE_TOOLS_VOLUME || 'mute-local_workspace-tools';
  const networkName = env.WORKSPACE_NETWORK || 'mute-local_default';
  // A task container replaces the shared workspace, so it gets the budget compose gives that
  // workspace. A deployment that sets nothing gets the conservative fallback.
  const memory = env.MUTE_WORKSPACE_MEMORY || defaultTaskMemory;
  const cpus = env.MUTE_WORKSPACE_CPUS || defaultTaskCpus;
  const containers = createTaskContainers({
    run,
    image,
    workspaceRoot: join(root, 'workspaces'),
    toolsVolume,
    networkName,
    memory,
    cpus,
  });
  startTaskContainerSweep({ run, maxAgeMs: 6 * 60 * 60 * 1000 });
  return { containers, taskDefaults: { image, toolsVolume, networkName, memory, cpus } };
}

export const dockerSpawn: WorkspaceCommandLauncher = spawn;

/**
 * The one wiring from environment to workspace. Composition and the tests call the same function
 * with the same shape, so a change here fails a test instead of quietly turning per-task
 * containers off in production.
 */
export interface ContainerWiring {
  /** The environment the process started with. */
  env: Record<string, string | undefined>;
  dataRoot: string;
  run: DockerRun;
  spawn: WorkspaceCommandLauncher;
  ready?(signal?: AbortSignal): Promise<void>;
  available?(): boolean;
}

export function containerWorkspace(wiring: ContainerWiring): Workspace {
  const { env, dataRoot } = wiring;
  return createDockerWorkspace({
    container: env.WORKSPACE_CONTAINER || sharedContainerName,
    workspaceRoot: join(dataRoot, 'workspaces'),
    ...taskContainerAdapters(env, dataRoot, wiring.run),
    spawn: wiring.spawn,
    ready: wiring.ready,
    available: wiring.available,
  });
}

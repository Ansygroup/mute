import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Workspace } from '../../ports/computer.ts';
import { threadIdentity } from '../../ports/thread-identity.ts';
import {
  localWorkspaceProcess,
  runWorkspaceCommand,
  type WorkspaceCommandLauncher,
} from '../docker/command.ts';
import {
  createCommandWorkspace,
  workspaceInstructions,
  type WorkspaceCommandInput,
} from '../docker/index.ts';

/**
 * The workspace for a deployment that runs the app in the same container as its tools.
 *
 * The command, the limits, the frames and the directory layout are the workspace container's; only
 * the way the supervisor starts differs, which is why this shares `createCommandWorkspace` and
 * `runWorkspaceCommand` instead of carrying a second copy. There are no per-task containers here:
 * without a Docker daemon there is nothing to start one with, so a task runs in its own directory
 * under the workspace root, in this container.
 */
export function createLocalWorkspace(options: {
  dataRoot: string;
  spawn?: WorkspaceCommandLauncher;
  /** Where a connected-CLI install runs. Defaults to /var/tmp, the container's install directory. */
  tmp?: string;
  ready?(signal?: AbortSignal): Promise<void>;
  available?(): boolean;
}): Workspace {
  const workspaceRoot = join(options.dataRoot, 'workspaces');
  const processes = localWorkspaceProcess(options.spawn ?? spawn, {
    workspaceRoot,
    tmp: options.tmp,
    // Outside the task directory on purpose: a task cannot write here, so the group id it stops by
    // Is the one Mute recorded, not one the task chose.
    groupsRoot: join(options.dataRoot, 'groups'),
  });
  const command = async (threadId: string, args: string[], input: WorkspaceCommandInput) => {
    // The supervisor starts in the task's directory, and a container creates that path for the
    // Task; here nothing else does, so the driver does before the first command needs it.
    const directory = join(workspaceRoot, threadIdentity(threadId));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await mkdir(join(options.dataRoot, 'groups'), { recursive: true, mode: 0o700 });
    return runWorkspaceCommand({ threadId, args, ...input, processes, workdir: directory });
  };
  const ready = options.ready;
  const run = ready
    ? async (threadId: string, args: string[], input: WorkspaceCommandInput) => {
        await ready(input.signal);
        return command(threadId, args, input);
      }
    : command;
  return createCommandWorkspace({
    workspaceRoot,
    instructions: workspaceInstructions,
    basePath: (id) => join(workspaceRoot, id),
    runCommand: run,
    runConnectedCommand: run,
    available: options.available,
  });
}

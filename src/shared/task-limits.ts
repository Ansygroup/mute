// What a task is allowed to reach inside its workspace sandbox, derived from the tools it declared.
// The network classification of each tool lives in src/shared/tool-classification.ts.
// A task that declares no network tool runs with the network off.
import { networkTools } from './tool-classification.ts';

export interface TaskLimits {
  network: boolean;
  paths: string[] | null;
  seconds?: number;
}

/**
 * True when a task's declared tools leave its sandbox without a network.
 *
 * The list names what the task said it would use, and only the tools that reach out turn the
 * sandbox's network on. A task that declared none of them runs with it off, which is a limit the
 * owner can see on the task rather than discover from a command that cannot reach anywhere.
 */
export function taskHasNoNetwork(tools: readonly string[] | undefined): boolean {
  return tools !== undefined && !tools.some((tool) => networkTools.has(tool));
}

export function taskLimits(
  tools: readonly string[] | undefined,
  options: { paths?: string[]; seconds?: number } = {},
): TaskLimits {
  const limits: TaskLimits = {
    // A task with no declared tool list keeps the default sandbox, network included.
    network: !taskHasNoNetwork(tools),
    paths: options.paths ?? null,
  };
  if (options.seconds !== undefined) limits.seconds = options.seconds;
  return limits;
}

/*
 * There is deliberately no sandboxEnvironment here any more.
 *
 * This module's caller is the shared container - the compose install, where MUTE_TASK_CONTAINERS is
 * off and a task runs in the server's own container. It used to stamp MUTE_SANDBOX_NETWORK,
 * MUTE_SANDBOX_PATHS and MUTE_SANDBOX_SECONDS into that container's environment. The only reader of
 * those names is src/server/sandbox/sandbox-run.sh, a bwrap fixture that nothing calls and no image
 * installs, so on the compose path the limit was a value a command could look at rather than a
 * boundary it ran inside - and a limit that is advertised and not enforced is worse than no limit,
 * because the next person to read the environment believes the task is confined.
 *
 * The per-task container keeps its copy of the same names (container-per-task.ts), where they are
 * documentation of a boundary that is real: the Docker flag at that file's --network argument.
 * Removing them there would lose a reader-facing description and gain nothing.
 */

export interface TaskSandbox {
  environment: Record<string, string>;
  timeoutMs?: number;
}

export function taskSandbox(
  tools: readonly string[] | undefined,
  options: { paths?: string[]; seconds?: number } = {},
): TaskSandbox {
  const limits = taskLimits(tools, options);
  // The timeout is enforced by the runtime that calls this, so it stays. The environment does not
  // carry the sandbox names; see the note above.
  return limits.seconds === undefined
    ? { environment: {} }
    : { environment: {}, timeoutMs: limits.seconds * 1000 };
}

export function cappedTimeout(
  timeoutMs: number | undefined,
  cap: number | undefined,
): number | undefined {
  if (cap === undefined) return timeoutMs;
  return timeoutMs === undefined ? cap : Math.min(timeoutMs, cap);
}

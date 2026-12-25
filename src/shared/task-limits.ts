// What a task is allowed to reach inside its workspace sandbox, derived from the tools it declared.
// The network classification of each tool lives in src/shared/tool-classification.ts.
// A task that declares no network tool runs with the network off.
import { classificationFor, networkTools } from './tool-classification.ts';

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
  return (
    tools !== undefined &&
    !tools.some((tool) => networkTools.has(tool) || classificationFor(tool)?.network)
  );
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

export function sandboxEnvironment(limits: TaskLimits): Record<string, string> {
  const environment: Record<string, string> = {};
  if (limits.paths) environment.MUTE_SANDBOX_PATHS = limits.paths.join(':');
  environment.MUTE_SANDBOX_NETWORK = limits.network ? '1' : '0';
  if (limits.seconds !== undefined) environment.MUTE_SANDBOX_SECONDS = String(limits.seconds);
  return environment;
}

export interface TaskSandbox {
  environment: Record<string, string>;
  timeoutMs?: number;
}

export function taskSandbox(
  tools: readonly string[] | undefined,
  options: { paths?: string[]; seconds?: number } = {},
): TaskSandbox {
  const limits = taskLimits(tools, options);
  const environment = sandboxEnvironment(limits);
  return limits.seconds === undefined
    ? { environment }
    : { environment, timeoutMs: limits.seconds * 1000 };
}

export function cappedTimeout(
  timeoutMs: number | undefined,
  cap: number | undefined,
): number | undefined {
  if (cap === undefined) return timeoutMs;
  return timeoutMs === undefined ? cap : Math.min(timeoutMs, cap);
}

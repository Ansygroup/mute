// What a task is allowed to reach inside its workspace sandbox, derived from the tools it declared.
// The network classification of each tool lives in src/shared/tool-classification.ts.
// A task that declares no network tool runs with the network off.
import { networkTools } from './tool-classification.ts';

export interface TaskLimits {
  network: boolean;
  paths: string[] | null;
  seconds?: number;
}

export function taskLimits(
  tools: readonly string[] | undefined,
  options: { paths?: string[]; seconds?: number } = {},
): TaskLimits {
  const limits: TaskLimits = {
    // A task with no declared tool list keeps the default sandbox, network included.
    network: tools === undefined ? true : tools.some((tool) => networkTools.has(tool)),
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

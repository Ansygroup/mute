// What a task is allowed to reach inside its workspace sandbox, derived from the tools it declared.
// The two facts about each tool live in src/shared/tool-classification.ts: whether its work calls
// out, and whether it runs in the task's box. The box's network follows only a tool that is both.
import { boxNetworkTools, networkTools } from './tool-classification.ts';

export interface TaskLimits {
  network: boolean;
  paths: string[] | null;
  seconds?: number;
}

/**
 * True when a task declared no tool that reaches out.
 *
 * This is the fact the task page shows. It answers a different question from `taskBoxNetwork` and
 * the two must not be merged: a task can declare a tool that reaches out from the server and still
 * have nothing in its box that needs a network.
 */
export function taskHasNoNetwork(tools: readonly string[] | undefined): boolean {
  return tools !== undefined && !tools.some((tool) => networkTools.has(tool));
}

/**
 * Whether the task's box has a network.
 *
 * Only a tool that both runs in the box and reaches out from it asks for one. A tool whose work
 * leaves from the server needs nothing inside the box, so a task that declared one of those runs
 * with its box offline. A task that declared no list at all keeps the default sandbox, network
 * included, because it made no claim to narrow.
 */
export function taskBoxNetwork(tools: readonly string[] | undefined): boolean {
  return tools === undefined || tools.some((tool) => boxNetworkTools.has(tool));
}

/**
 * Why a task's box has no network, when it has none.
 *
 * `declared-none`: the task declared no tool that reaches out at all.
 * `reaches-from-server`: it declared tools that reach out, and they do it from Mute rather than
 * from the task's own box, so the box stays offline.
 *
 * The task page says which of the two it is, because they are different facts and one sentence
 * cannot be true of both.
 */
export type TaskNetworkReason = 'declared-none' | 'reaches-from-server';

export function taskNetworkReason(
  tools: readonly string[] | undefined,
): TaskNetworkReason | undefined {
  if (taskBoxNetwork(tools)) return undefined;
  return taskHasNoNetwork(tools) ? 'declared-none' : 'reaches-from-server';
}

export function taskLimits(
  tools: readonly string[] | undefined,
  options: { paths?: string[]; seconds?: number } = {},
): TaskLimits {
  const limits: TaskLimits = {
    // A task with no declared tool list keeps the default sandbox, network included.
    network: taskBoxNetwork(tools),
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

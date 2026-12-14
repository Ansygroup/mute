import { join } from 'node:path';

export interface WorkerPaths {
  root: string;
  workspace: string;
  browserProfile: string;
  files: string;
}

const safeId = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * Each worker gets its own directory tree, including its own browser profile,
 * so two workers never write to the same files or share a cookie jar.
 */
export function workerPaths(runRoot: string, workerId: string): WorkerPaths {
  if (!safeId.test(workerId))
    throw new Error(
      `Worker id ${JSON.stringify(workerId)} must be lowercase letters, digits or dashes.`,
    );
  const root = join(runRoot, workerId);
  return {
    root,
    workspace: join(root, 'workspace'),
    browserProfile: join(root, 'browser'),
    files: join(root, 'files'),
  };
}

/**
 * What a worker may never use, by kind rather than by name.
 *
 * A deny list, not an allow list: a tool added tomorrow reaches a worker without anyone
 * Remembering this file, and only a tool that moves money, uses a secret, changes permissions
 * Or speaks to someone outside needs a decision before it does.
 */
export const workerDenied = [
  // Money: paying, checking out, buying.
  /pay|checkout|check_out|purchase|billing|^buy|order/i,
  // Secrets: reading, using or revealing one.
  /vault|password|passcode|secret|api[_-]?key|credential|token/i,
  // Permissions: signing in, accounts, granting access.
  /sign[_-]?in|signin|log[_-]?in|login|account|permission|grant|access/i,
  // Speaking to someone outside: an outbound message is the owner's voice, not a worker's.
  /send[_-]?(email|mail|message|sms|dm)/i,
  /(^|[_-])post([_-]|$)/i,
  /publish|share|submit[_-]?form/i,
] as const;

/** Whether this tool is one a worker may not use. */
export function deniedForWorker(tool: string): boolean {
  return workerDenied.some((rule) => rule.test(tool));
}

/**
 * The tool surface one worker may use: everything the run offers, minus the three kinds above.
 * A worker never sees a tool it was not given, so this list is the whole surface.
 */
export function workerToolSurface(allTools: readonly string[]): string[] {
  return [...new Set(allTools)].filter((tool) => !deniedForWorker(tool));
}

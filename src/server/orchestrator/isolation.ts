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
 * The tool surface one worker may use. A worker never sees a tool it was not
 * given, so the dispatcher's list is the whole surface.
 */
export function workerToolSurface(
  allTools: readonly string[],
  allowed: readonly string[],
): string[] {
  const keep = new Set(allowed);
  return [...new Set(allTools)].filter((tool) => keep.has(tool));
}
